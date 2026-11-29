import {
  members,
  modelCredentials,
  modelRoleAssignments,
  modelSettings,
  modelSpend,
  type TenantTx,
  withTenant,
} from "@delegate/db";
import {
  catalogProvider,
  CREDENTIAL_FIELD_NAMES,
  endpointFromFields,
  DEFAULT_BYOK_CONTEXT_WINDOW,
  EFFORT_LABELS,
  isSandboxProvider,
  loadCredentialCatalog,
  loadProviderCatalog,
  MODEL_ROLES,
  modelDisplayName,
  modelEffort,
  normaliseSecretInput,
  redactSecrets,
  SANDBOX_PROVIDER_ID,
  secretTail,
  type AgentModelChoice,
  type CatalogProvider,
  type CredentialFieldName,
  type EffortLevel,
  type ModelRole,
  type RunByok,
  type RunByokEntry,
} from "@delegate/runtime";
import {
  createVercelSandboxProvider,
  CustomBaseUrlError,
  fieldFormatProblem,
  missingFields,
  SandboxCredentialRefusedError,
  type VercelSandboxCredentials,
  pinnedFetchFor,
  validateCredential,
  checkProviderEndpoint,
  type CredentialCheck,
  type CredentialValues,
} from "@delegate/runtime/server";
import { and, count, desc, eq, sql } from "drizzle-orm";

import { type AppDatabase } from "./db";
import { MODEL_KEYS_ENCRYPTION_MISSING_MESSAGE, type SecretBox } from "./secrets";

export interface StoreDeps {
  app: AppDatabase;
  box: SecretBox | null;
  fetchImpl?: typeof fetch;
  now?: () => Date;
  endpoint?: {
    production: boolean;
    selfHostedOwner: boolean;
    resolveDns: (host: string) => Promise<string[]>;
  };
  checkSandbox?: (credentials: VercelSandboxCredentials) => Promise<CredentialCheck>;
}

export const SANDBOX_CHECK_MS = 10_000;

export async function checkVercelSandbox(
  credentials: VercelSandboxCredentials,
): Promise<CredentialCheck> {
  const result = (status: CredentialCheck["status"], message: string): CredentialCheck => ({
    status,
    message,
    models: [],
    warnings: [],
  });
  try {
    const sandbox = await createVercelSandboxProvider(credentials, {
      sessionMs: SANDBOX_CHECK_MS,
    }).create();
    await sandbox.close();
    return result("valid", "A 10-second sandbox started and stopped on your Vercel account.");
  } catch (error) {
    const reason = redactSecrets(error instanceof Error ? error.message : "", [credentials.token]);
    return error instanceof SandboxCredentialRefusedError
      ? result(
          "invalid",
          "Vercel refused this token for that team and project. Check that the token is scoped to the team.",
        )
      : result("unreachable", `Vercel Sandbox did not start: ${reason.slice(0, 160)}`);
  }
}

function sandboxCredentials(values: CredentialValues): VercelSandboxCredentials | null {
  const token = values.accessToken ?? "";
  const teamId = values.teamId ?? "";
  const projectId = values.projectId ?? "";
  return token === "" || teamId === "" || projectId === "" ? null : { token, teamId, projectId };
}

async function checkCredential(
  deps: StoreDeps,
  provider: CatalogProvider,
  values: CredentialValues,
  endpoint: { fetchImpl: typeof fetch } | null,
): Promise<CredentialCheck> {
  if (!isSandboxProvider(provider))
    return validateCredential(provider, values, validateDeps(deps, endpoint));
  const credentials = sandboxCredentials(values);
  if (credentials === null)
    return {
      status: "needs_field",
      message: `${provider.name} needs every field.`,
      models: [],
      warnings: [],
    };
  return (deps.checkSandbox ?? checkVercelSandbox)(credentials);
}

async function checkedEndpoint(
  deps: StoreDeps,
  provider: CatalogProvider,
  values: CredentialValues,
): Promise<{ addresses: string[]; loopback: boolean; fetchImpl: typeof fetch } | null> {
  if (!endpointFromFields(provider)) return null;
  if (deps.endpoint === undefined)
    throw new ModelCredentialError(
      "invalid_field",
      "Custom model addresses are not available here.",
    );
  try {
    const checked = await checkProviderEndpoint(provider, values, deps.endpoint);
    if (checked === null) return null;
    return {
      addresses: checked.addresses,
      loopback: checked.loopback,
      fetchImpl:
        deps.fetchImpl ??
        pinnedFetchFor(checked.url, checked.addresses, { loopback: checked.loopback }),
    };
  } catch (error) {
    if (error instanceof CustomBaseUrlError)
      throw new ModelCredentialError("invalid_field", error.message);
    throw error;
  }
}

export interface StoreScope {
  userId: string;
  workspaceId: string;
}

export interface CredentialSummary {
  id: string;
  providerId: string;
  label: string;
  keyTail: string;
  fieldNames: CredentialFieldName[];
  createdAt: string;
  expiresAt: string | null;
  lastStatus: CredentialCheck["status"] | null;
}

export type ModelCredentialErrorCode =
  "encryption_key_missing" | "needs_field" | "invalid_field" | "not_found" | "limit" | "forbidden";

export class ModelCredentialError extends Error {
  override readonly name = "ModelCredentialError";
  constructor(
    readonly code: ModelCredentialErrorCode,
    message: string,
  ) {
    super(message);
  }
}

export const MAX_CREDENTIALS = 20;
export const MAX_ENTRIES_PER_ROLE = 3;
export const MODEL_KEYS_FORBIDDEN_MESSAGE = "Your role cannot change model keys.";

const WRITER_ROLES = new Set(["owner", "admin"]);

const FIELD_NAMES = new Set<string>(CREDENTIAL_FIELD_NAMES);

function requireBox(deps: StoreDeps): SecretBox {
  if (deps.box === null)
    throw new ModelCredentialError("encryption_key_missing", MODEL_KEYS_ENCRYPTION_MISSING_MESSAGE);
  return deps.box;
}

function cleanValues(
  provider: CatalogProvider,
  raw: Readonly<Record<string, string>>,
): CredentialValues {
  const allowed = new Set(provider.fields.map((field) => field.name));
  const values: Partial<Record<CredentialFieldName, string>> = {};
  for (const [name, value] of Object.entries(raw)) {
    if (!FIELD_NAMES.has(name) || !allowed.has(name as CredentialFieldName))
      throw new ModelCredentialError(
        "invalid_field",
        `${provider.name} has no field called ${name}.`,
      );
    const field = provider.fields.find((candidate) => candidate.name === name);
    const cleaned =
      field?.secret === true && name !== "serviceAccountJson"
        ? normaliseSecretInput(value)
        : value.trim();
    if (cleaned !== "") values[name as CredentialFieldName] = cleaned;
  }
  return values;
}

function tailOf(provider: CatalogProvider, values: CredentialValues): string {
  const secret = provider.fields.find((field) => field.secret && (values[field.name] ?? "") !== "");
  return secret === undefined ? "" : secretTail(secret.name, values[secret.name] ?? "");
}

type CredentialRow = typeof modelCredentials.$inferSelect;

function summaryOf(row: CredentialRow): CredentialSummary {
  return {
    id: row.id,
    providerId: row.providerId,
    label: row.label,
    keyTail: row.keyTail,
    fieldNames: row.fieldNames.filter((name): name is CredentialFieldName => FIELD_NAMES.has(name)),
    createdAt: row.createdAt.toISOString(),
    expiresAt: row.expiresAt?.toISOString() ?? null,
    lastStatus: row.lastStatus ?? null,
  };
}

async function requireWriter(deps: StoreDeps, scope: StoreScope): Promise<void> {
  const [member] = await withTenant(deps.app.db, scope.userId, (tx) =>
    tx
      .select({ role: members.role })
      .from(members)
      .where(and(eq(members.workspaceId, scope.workspaceId), eq(members.userId, scope.userId))),
  );
  if (member === undefined || !WRITER_ROLES.has(member.role))
    throw new ModelCredentialError("forbidden", MODEL_KEYS_FORBIDDEN_MESSAGE);
}

const limitReached = () =>
  new ModelCredentialError(
    "limit",
    `A workspace can save at most ${String(MAX_CREDENTIALS)} model keys.`,
  );

function validateDeps(deps: StoreDeps, endpoint: { fetchImpl: typeof fetch } | null = null) {
  const fetchImpl = endpoint?.fetchImpl ?? deps.fetchImpl;
  return {
    ...(fetchImpl === undefined ? {} : { fetchImpl }),
    ...(deps.now === undefined ? {} : { now: deps.now }),
  };
}

export async function saveCredential(
  deps: StoreDeps,
  input: {
    workspaceId: string;
    actorId: string;
    providerId: string;
    label: string;
    values: Readonly<Record<string, string>>;
  },
): Promise<{ summary: CredentialSummary; check: CredentialCheck }> {
  const box = requireBox(deps);
  const scope = { userId: input.actorId, workspaceId: input.workspaceId };
  await requireWriter(deps, scope);
  const provider = catalogProvider(loadCredentialCatalog(), input.providerId);
  const values = cleanValues(provider, input.values);
  const missing = missingFields(provider, values);
  if (missing.length > 0) {
    const labels = provider.fields.filter((f) => missing.includes(f.name)).map((f) => f.label);
    throw new ModelCredentialError("needs_field", `${provider.name} needs: ${labels.join(", ")}.`);
  }
  const problem = fieldFormatProblem(provider, values);
  if (problem !== undefined) throw new ModelCredentialError("needs_field", problem);
  if ((await credentialCount(deps, scope)) >= MAX_CREDENTIALS) throw limitReached();
  const endpoint = await checkedEndpoint(deps, provider, values);
  const check = await checkCredential(deps, provider, values, endpoint);
  const id = crypto.randomUUID();
  const label = input.label.trim().slice(0, 80) || provider.name;
  const [row] = await withTenant(deps.app.db, input.actorId, async (tx) => {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${`model_credentials:${input.workspaceId}`}, 0))`,
    );
    const [existing] = await tx
      .select({ total: count() })
      .from(modelCredentials)
      .where(eq(modelCredentials.workspaceId, input.workspaceId));
    if ((existing?.total ?? 0) >= MAX_CREDENTIALS) throw limitReached();
    return tx
      .insert(modelCredentials)
      .values({
        id,
        workspaceId: input.workspaceId,
        providerId: provider.id,
        label,
        ciphertext: box.seal(JSON.stringify(values), id),
        fieldNames: Object.keys(values),
        keyTail: tailOf(provider, values),
        lastCheckedAt: deps.now?.() ?? new Date(),
        lastStatus: check.status,
      })
      .returning();
  });
  if (row === undefined) throw new ModelCredentialError("not_found", "The key was not saved.");
  return { summary: summaryOf(row), check };
}

async function credentialCount(deps: StoreDeps, scope: StoreScope): Promise<number> {
  const [row] = await withTenant(deps.app.db, scope.userId, (tx) =>
    tx
      .select({ total: count() })
      .from(modelCredentials)
      .where(eq(modelCredentials.workspaceId, scope.workspaceId)),
  );
  return row?.total ?? 0;
}

export async function listCredentials(
  deps: StoreDeps,
  scope: StoreScope,
): Promise<CredentialSummary[]> {
  const rows = await withTenant(deps.app.db, scope.userId, (tx) =>
    tx
      .select()
      .from(modelCredentials)
      .where(eq(modelCredentials.workspaceId, scope.workspaceId))
      .orderBy(modelCredentials.createdAt),
  );
  return rows.map(summaryOf);
}

export async function deleteCredential(
  deps: StoreDeps,
  scope: StoreScope,
  credentialId: string,
): Promise<boolean> {
  await requireWriter(deps, scope);
  const deleted = await withTenant(deps.app.db, scope.userId, (tx) =>
    tx
      .delete(modelCredentials)
      .where(
        and(
          eq(modelCredentials.id, credentialId),
          eq(modelCredentials.workspaceId, scope.workspaceId),
        ),
      )
      .returning({ id: modelCredentials.id }),
  );
  return deleted.length > 0;
}

function openValues(box: SecretBox, row: CredentialRow): CredentialValues | null {
  try {
    const parsed = JSON.parse(box.open(row.ciphertext, row.id)) as unknown;
    if (typeof parsed !== "object" || parsed === null) return null;
    const values: Partial<Record<CredentialFieldName, string>> = {};
    for (const [name, value] of Object.entries(parsed))
      if (FIELD_NAMES.has(name) && typeof value === "string")
        values[name as CredentialFieldName] = value;
    return values;
  } catch {
    return null;
  }
}

async function credentialRow(
  deps: StoreDeps,
  scope: StoreScope,
  credentialId: string,
): Promise<CredentialRow> {
  const [row] = await withTenant(deps.app.db, scope.userId, (tx) =>
    tx
      .select()
      .from(modelCredentials)
      .where(
        and(
          eq(modelCredentials.id, credentialId),
          eq(modelCredentials.workspaceId, scope.workspaceId),
        ),
      ),
  );
  if (row === undefined) throw new ModelCredentialError("not_found", "That key does not exist.");
  return row;
}

async function validateStored(
  deps: StoreDeps,
  providerId: string,
  values: CredentialValues,
): Promise<CredentialCheck> {
  const provider = catalogProvider(loadCredentialCatalog(), providerId);
  try {
    const endpoint = await checkedEndpoint(deps, provider, values);
    return await checkCredential(deps, provider, values, endpoint);
  } catch (error) {
    if (error instanceof ModelCredentialError)
      return { status: "unreachable", message: error.message, models: [], warnings: [] };
    throw error;
  }
}

export async function testCredential(
  deps: StoreDeps,
  scope: StoreScope,
  credentialId: string,
): Promise<CredentialCheck> {
  const box = requireBox(deps);
  await requireWriter(deps, scope);
  const row = await credentialRow(deps, scope, credentialId);
  const values = openValues(box, row);
  const check: CredentialCheck =
    values === null
      ? {
          status: "invalid",
          message: "This key can no longer be read. Delete it and add it again.",
          models: [],
          warnings: [],
        }
      : await validateStored(deps, row.providerId, values);
  await withTenant(deps.app.db, scope.userId, (tx) =>
    tx
      .update(modelCredentials)
      .set({
        lastStatus: check.status,
        lastCheckedAt: deps.now?.() ?? new Date(),
      })
      .where(eq(modelCredentials.id, row.id)),
  );
  return check;
}

export type RoleModelChoice = Readonly<
  Record<
    ModelRole,
    readonly {
      credentialId: string;
      model: string;
      contextWindow?: number | null | undefined;
      supportsTools?: boolean | undefined;
      effort?: EffortLevel | null | undefined;
    }[]
  >
>;

async function checkRoleChoice(
  deps: StoreDeps,
  scope: StoreScope,
  choice: RoleModelChoice,
): Promise<void> {
  const owned = new Map(
    (await listCredentials(deps, scope))
      .filter((row) => row.providerId !== SANDBOX_PROVIDER_ID)
      .map((row) => [row.id, row.providerId] as const),
  );
  const catalog = loadProviderCatalog();
  for (const role of MODEL_ROLES) {
    const entries = choice[role];
    if (entries.length > MAX_ENTRIES_PER_ROLE)
      throw new ModelCredentialError(
        "limit",
        `A role can use at most ${String(MAX_ENTRIES_PER_ROLE)} models.`,
      );
    for (const entry of entries) {
      const providerId = owned.get(entry.credentialId);
      if (providerId === undefined)
        throw new ModelCredentialError("not_found", "That key does not exist.");
      const effort = entry.effort ?? undefined;
      if (effort === undefined) continue;
      const provider = catalogProvider(catalog, providerId);
      const model = entry.model.trim();
      if (modelEffort(provider, model, effort) === undefined)
        throw new ModelCredentialError(
          "invalid_field",
          `${modelDisplayName(provider, model)} does not take the ${EFFORT_LABELS[effort]} effort level.`,
        );
    }
  }
}

async function writeRoleChoice(
  tx: TenantTx,
  scope: StoreScope,
  choice: RoleModelChoice,
): Promise<void> {
  await tx
    .delete(modelRoleAssignments)
    .where(eq(modelRoleAssignments.workspaceId, scope.workspaceId));
  const rows = MODEL_ROLES.flatMap((role) =>
    choice[role].map((entry, position) => ({
      workspaceId: scope.workspaceId,
      role,
      position,
      credentialId: entry.credentialId,
      model: entry.model.trim(),
      contextWindow: entry.contextWindow ?? null,
      supportsTools: entry.supportsTools ?? true,
      effort: entry.effort ?? null,
    })),
  );
  if (rows.length > 0) await tx.insert(modelRoleAssignments).values(rows);
}

export async function assignRoleModels(
  deps: StoreDeps,
  scope: StoreScope,
  choice: RoleModelChoice,
): Promise<void> {
  await requireWriter(deps, scope);
  await checkRoleChoice(deps, scope, choice);
  await withTenant(deps.app.db, scope.userId, (tx) => writeRoleChoice(tx, scope, choice));
}

const monthStart = (now: Date): string =>
  `${String(now.getUTCFullYear())}-${String(now.getUTCMonth() + 1).padStart(2, "0")}-01`;

const providerName = (id: string): string =>
  loadCredentialCatalog().providers.find((provider) => provider.id === id)?.name ?? id;

export async function loadSandboxCredential(
  deps: StoreDeps,
  scope: StoreScope,
  now: Date,
): Promise<{ credentialId: string; token: string; teamId: string; projectId: string } | null> {
  if (deps.box === null) return null;
  const rows = await withTenant(deps.app.db, scope.userId, (tx) =>
    tx
      .select()
      .from(modelCredentials)
      .where(
        and(
          eq(modelCredentials.workspaceId, scope.workspaceId),
          eq(modelCredentials.providerId, SANDBOX_PROVIDER_ID),
        ),
      )
      .orderBy(desc(modelCredentials.createdAt)),
  );
  for (const row of rows) {
    if (row.workspaceId !== scope.workspaceId) continue;
    if (row.expiresAt !== null && row.expiresAt.getTime() <= now.getTime()) continue;
    if (row.lastStatus === "invalid" || row.lastStatus === "needs_field") continue;
    const values = openValues(deps.box, row);
    const credentials = values === null ? null : sandboxCredentials(values);
    if (credentials !== null) return { credentialId: row.id, ...credentials };
  }
  return null;
}

async function loadAssignedCredential(
  deps: StoreDeps,
  scope: StoreScope,
  now: Date,
  assigned: Extract<AgentModelChoice, { kind: "own" }>,
): Promise<RunByok | { unavailable: string }> {
  const loaded = await withTenant(deps.app.db, scope.userId, async (tx) => ({
    credentials: await tx
      .select()
      .from(modelCredentials)
      .where(
        and(
          eq(modelCredentials.workspaceId, scope.workspaceId),
          eq(modelCredentials.id, assigned.credentialId),
        ),
      ),
    settings: await tx
      .select()
      .from(modelSettings)
      .where(eq(modelSettings.workspaceId, scope.workspaceId)),
    spend: await tx
      .select()
      .from(modelSpend)
      .where(
        and(eq(modelSpend.workspaceId, scope.workspaceId), eq(modelSpend.month, monthStart(now))),
      ),
  }));
  const row = loaded.credentials[0];
  const missing = {
    unavailable: `The key this agent uses (${providerName(assigned.providerId)}) is no longer saved. Pick another model for the agent or add the key again in Settings → Models.`,
  };
  if (row?.workspaceId !== scope.workspaceId || row.providerId !== assigned.providerId)
    return missing;
  const problem = (text: string) => ({
    unavailable: `The ${providerName(row.providerId)} key this agent uses ${text}. Add it again in Settings → Models.`,
  });
  if (row.expiresAt !== null && row.expiresAt.getTime() <= now.getTime())
    return problem("has expired");
  const values = deps.box === null ? null : openValues(deps.box, row);
  if (values === null) return problem("could not be opened");
  const catalog = loadProviderCatalog();
  const provider = catalog.providers.find((candidate) => candidate.id === row.providerId);
  if (provider === undefined) return problem("is for a provider Delegate no longer lists");
  let endpoint: Awaited<ReturnType<typeof checkedEndpoint>>;
  try {
    endpoint = await checkedEndpoint(deps, provider, values);
  } catch {
    return problem("points at an address Delegate cannot use right now");
  }
  const known = provider.defaultModels.find((model) => model.id === assigned.model);
  const entry: RunByokEntry = {
    credentialId: row.id,
    model: assigned.model,
    contextWindow: known?.contextWindow ?? DEFAULT_BYOK_CONTEXT_WINDOW,
    supportsTools: true,
    price: known?.price ?? null,
    ...(assigned.effort === undefined ? {} : { effort: assigned.effort }),
  };
  const settings = loaded.settings[0];
  const monthCap = settings?.monthCapMicroUsd ?? 20_000_000;
  const spent = loaded.spend[0]?.microUsd ?? 0;
  return {
    credentials: [
      {
        credentialId: row.id,
        providerId: row.providerId,
        values,
        ...(endpoint === null
          ? {}
          : { pinnedAddresses: endpoint.addresses, loopback: endpoint.loopback }),
      },
    ],
    roles: { planner: [entry], worker: [entry], fast: [entry] },
    fallbackToFree: settings?.fallbackToFree ?? false,
    caps: {
      runMicroUsd: settings?.runCapMicroUsd ?? 2_000_000,
      monthRemainingMicroUsd: Math.max(0, monthCap - spent),
      unpricedTokens: settings?.unpricedTokenCap ?? 300_000,
    },
  };
}

export async function loadRunCredentials(
  deps: StoreDeps,
  scope: StoreScope,
  now: Date,
  agentModel?: AgentModelChoice,
): Promise<RunByok | { unavailable: string } | null> {
  if (agentModel?.kind === "free") return null;
  if (agentModel?.kind === "own") return loadAssignedCredential(deps, scope, now, agentModel);
  const box = deps.box;
  const loaded = await withTenant(deps.app.db, scope.userId, async (tx) => ({
    assignments: await tx
      .select()
      .from(modelRoleAssignments)
      .where(eq(modelRoleAssignments.workspaceId, scope.workspaceId))
      .orderBy(modelRoleAssignments.role, modelRoleAssignments.position),
    credentials: await tx
      .select()
      .from(modelCredentials)
      .where(eq(modelCredentials.workspaceId, scope.workspaceId)),
    settings: await tx
      .select()
      .from(modelSettings)
      .where(eq(modelSettings.workspaceId, scope.workspaceId)),
    spend: await tx
      .select()
      .from(modelSpend)
      .where(
        and(eq(modelSpend.workspaceId, scope.workspaceId), eq(modelSpend.month, monthStart(now))),
      ),
  }));
  if (loaded.assignments.length === 0 || loaded.settings[0]?.useFreeModels === true) return null;
  const catalog = loadProviderCatalog();
  const opened = new Map<string, RunByok["credentials"][number]>();
  const assigned = new Set(loaded.assignments.map((assignment) => assignment.credentialId));
  const settle = (row: (typeof loaded.credentials)[number], problem: string) =>
    ({
      unavailable: `Your ${providerName(row.providerId)} key ${problem}. Add it again in Settings → Models.`,
    }) as const;
  for (const row of loaded.credentials) {
    if (!assigned.has(row.id)) continue;
    if (row.expiresAt !== null && row.expiresAt.getTime() <= now.getTime())
      return settle(row, "has expired");
    const values = box === null ? null : openValues(box, row);
    if (values === null) return settle(row, "could not be opened");
    const provider = catalog.providers.find((candidate) => candidate.id === row.providerId);
    if (provider === undefined) return settle(row, "is for a provider Delegate no longer lists");
    let endpoint: Awaited<ReturnType<typeof checkedEndpoint>>;
    try {
      endpoint = await checkedEndpoint(deps, provider, values);
    } catch {
      return settle(row, "points at an address Delegate cannot use right now");
    }
    opened.set(row.id, {
      credentialId: row.id,
      providerId: row.providerId,
      values,
      ...(endpoint === null
        ? {}
        : { pinnedAddresses: endpoint.addresses, loopback: endpoint.loopback }),
    });
  }
  const roles: Record<ModelRole, RunByokEntry[]> = { planner: [], worker: [], fast: [] };
  for (const assignment of loaded.assignments) {
    const credential = opened.get(assignment.credentialId);
    if (credential === undefined) continue;
    const known = catalog.providers
      .find((provider) => provider.id === credential.providerId)
      ?.defaultModels.find((model) => model.id === assignment.model);
    roles[assignment.role].push({
      credentialId: assignment.credentialId,
      model: assignment.model,
      contextWindow:
        assignment.contextWindow ?? known?.contextWindow ?? DEFAULT_BYOK_CONTEXT_WINDOW,
      supportsTools: assignment.supportsTools,
      price: known?.price ?? null,
      ...(assignment.effort === null ? {} : { effort: assignment.effort }),
    });
  }
  const filled = (["worker", "planner", "fast"] as const)
    .map((role) => roles[role])
    .find((entries) => entries.length > 0);
  if (filled === undefined) return null;
  for (const role of MODEL_ROLES) if (roles[role].length === 0) roles[role] = [...filled];
  const used = new Set(MODEL_ROLES.flatMap((role) => roles[role].map((e) => e.credentialId)));
  const settings = loaded.settings[0];
  const monthCap = settings?.monthCapMicroUsd ?? 20_000_000;
  const spent = loaded.spend[0]?.microUsd ?? 0;
  return {
    credentials: [...used].flatMap((credentialId) => {
      const credential = opened.get(credentialId);
      return credential === undefined ? [] : [credential];
    }),
    roles,
    fallbackToFree: settings?.fallbackToFree ?? false,
    caps: {
      runMicroUsd: settings?.runCapMicroUsd ?? 2_000_000,
      monthRemainingMicroUsd: Math.max(0, monthCap - spent),
      unpricedTokens: settings?.unpricedTokenCap ?? 300_000,
    },
  };
}

export interface ModelSettingsView {
  fallbackToFree: boolean;
  useFreeModels: boolean;
  runCapUsd: number;
  monthCapUsd: number;
  unpricedTokenCap: number;
  monthSpentUsd: number;
}

export interface RoleAssignmentView {
  credentialId: string;
  model: string;
  effort: EffortLevel | null;
  contextWindow: number | null;
  supportsTools: boolean;
}

export interface ModelsOverview {
  credentials: CredentialSummary[];
  roles: Record<ModelRole, RoleAssignmentView[]>;
  settings: ModelSettingsView;
}

const usd = (micro: number): number => Math.round(micro) / 1_000_000;

export async function modelsOverview(
  deps: StoreDeps,
  scope: StoreScope,
  now: Date,
): Promise<ModelsOverview> {
  const credentials = await listCredentials(deps, scope);
  const loaded = await withTenant(deps.app.db, scope.userId, async (tx) => ({
    assignments: await tx
      .select()
      .from(modelRoleAssignments)
      .where(eq(modelRoleAssignments.workspaceId, scope.workspaceId))
      .orderBy(modelRoleAssignments.role, modelRoleAssignments.position),
    settings: await tx
      .select()
      .from(modelSettings)
      .where(eq(modelSettings.workspaceId, scope.workspaceId)),
    spend: await tx
      .select()
      .from(modelSpend)
      .where(
        and(eq(modelSpend.workspaceId, scope.workspaceId), eq(modelSpend.month, monthStart(now))),
      ),
  }));
  const roles: Record<ModelRole, RoleAssignmentView[]> = { planner: [], worker: [], fast: [] };
  for (const row of loaded.assignments)
    roles[row.role].push({
      credentialId: row.credentialId,
      model: row.model,
      effort: row.effort ?? null,
      contextWindow: row.contextWindow ?? null,
      supportsTools: row.supportsTools,
    });
  const settings = loaded.settings[0];
  return {
    credentials,
    roles,
    settings: {
      fallbackToFree: settings?.fallbackToFree ?? false,
      useFreeModels: settings?.useFreeModels ?? false,
      runCapUsd: usd(settings?.runCapMicroUsd ?? 2_000_000),
      monthCapUsd: usd(settings?.monthCapMicroUsd ?? 20_000_000),
      unpricedTokenCap: settings?.unpricedTokenCap ?? 300_000,
      monthSpentUsd: usd(loaded.spend[0]?.microUsd ?? 0),
    },
  };
}

export interface ModelSettingsInput {
  fallbackToFree: boolean;
  useFreeModels: boolean;
  runCapUsd: number;
  monthCapUsd: number;
  unpricedTokenCap: number;
}

async function writeSettings(
  tx: TenantTx,
  scope: StoreScope,
  input: ModelSettingsInput,
): Promise<void> {
  const values = {
    fallbackToFree: input.fallbackToFree,
    useFreeModels: input.useFreeModels,
    runCapMicroUsd: Math.round(input.runCapUsd * 1_000_000),
    monthCapMicroUsd: Math.round(input.monthCapUsd * 1_000_000),
    unpricedTokenCap: input.unpricedTokenCap,
  };
  await tx
    .insert(modelSettings)
    .values({ workspaceId: scope.workspaceId, ...values })
    .onConflictDoUpdate({ target: modelSettings.workspaceId, set: values });
}

export async function saveModelSettings(
  deps: StoreDeps,
  scope: StoreScope,
  input: ModelSettingsInput & { roles: RoleModelChoice },
): Promise<void> {
  await requireWriter(deps, scope);
  await checkRoleChoice(deps, scope, input.roles);
  await withTenant(deps.app.db, scope.userId, async (tx) => {
    await writeRoleChoice(tx, scope, input.roles);
    await writeSettings(tx, scope, input);
  });
}
