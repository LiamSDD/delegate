import {
  CREDENTIAL_FIELD_NAMES,
  EffortLevelSchema,
  MODEL_ROLES,
  type ModelRole,
} from "@delegate/runtime";
import { z } from "zod";

import { isByokEnabled, type ModelsFeature } from "@/flags";

import { type ApiDeps, apiError } from "./api";
import {
  bodyError,
  ensuredSession,
  existingSession,
  guardMutation,
  readBody,
} from "./connections-api";
import {
  deleteCredential,
  ModelCredentialError,
  modelsOverview,
  saveCredential,
  saveModelSettings,
  testCredential,
  type StoreDeps,
} from "./model-credentials";
import { type AppDatabase } from "./db";
import { SecretStoreError } from "./secrets";

const NO_STORE = { "Cache-Control": "no-store" };

export interface ModelSettingsDeps {
  api: Pick<ApiDeps, "app" | "secret" | "production">;
  env: Record<string, string | undefined>;
  flags?: Readonly<Record<ModelsFeature, boolean>>;
  store: (app: AppDatabase) => StoreDeps;
  now?: () => Date;
}

const valuesShape = Object.fromEntries(
  CREDENTIAL_FIELD_NAMES.map((name) => [name, z.string().max(8192).optional()]),
) as Record<(typeof CREDENTIAL_FIELD_NAMES)[number], z.ZodOptional<z.ZodString>>;

export const SaveCredentialRequestSchema = z.strictObject({
  providerId: z.string().regex(/^[a-z0-9-]{1,64}$/),
  label: z.string().trim().min(1).max(60),
  values: z.strictObject(valuesShape),
});

const roleEntries = z
  .array(
    z.strictObject({
      credentialId: z.uuid(),
      model: z.string().trim().min(1).max(200),
      contextWindow: z.number().int().positive().max(100_000_000).nullable().optional(),
      supportsTools: z.boolean().optional(),
      effort: EffortLevelSchema.nullable().optional(),
    }),
  )
  .max(3);

export const RoleAssignmentsRequestSchema = z
  .strictObject({
    roles: z.strictObject(
      Object.fromEntries(MODEL_ROLES.map((role) => [role, roleEntries])) as Record<
        ModelRole,
        typeof roleEntries
      >,
    ),
    fallbackToFree: z.boolean(),
    useFreeModels: z.boolean(),
    runCapUsd: z.number().min(0.1).max(500),
    monthCapUsd: z.number().min(1).max(5000),
    unpricedTokenCap: z.number().int().min(10_000).max(2_000_000),
  })
  .refine((body) => body.runCapUsd <= body.monthCapUsd, {
    error: "The run cap cannot be above the month cap.",
    path: ["runCapUsd"],
  });

function issues(error: z.ZodError): string[] {
  return error.issues.map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`);
}

const off = () => apiError(404, "not_found", "Not found.");

function storeError(failure: unknown): Response {
  if (failure instanceof ModelCredentialError) {
    if (failure.code === "forbidden") return apiError(403, "forbidden", failure.message);
    const status =
      failure.code === "encryption_key_missing" ? 503 : failure.code === "not_found" ? 404 : 400;
    return apiError(
      status,
      status === 503 ? "unavailable" : status === 404 ? "not_found" : "invalid_request",
      failure.message,
    );
  }
  if (failure instanceof SecretStoreError) return apiError(503, "unavailable", failure.message);
  if (failure instanceof Error && failure.message.startsWith("Unknown provider"))
    return apiError(400, "invalid_request", failure.message);
  throw failure;
}

export async function handleModelsOverview(request: Request, deps: ModelSettingsDeps) {
  if (!isByokEnabled(deps.env, deps.flags)) return off();
  const { app, session } = await existingSession(request, deps);
  if (session === null)
    return Response.json(
      {
        credentials: [],
        roles: { planner: [], worker: [], fast: [] },
        settings: null,
      },
      { headers: NO_STORE },
    );
  return Response.json(await modelsOverview(deps.store(app), session, deps.now?.() ?? new Date()), {
    headers: NO_STORE,
  });
}

export async function handleSaveCredential(request: Request, deps: ModelSettingsDeps) {
  if (!isByokEnabled(deps.env, deps.flags)) return off();
  const guard = guardMutation(request);
  if (guard !== null) return guard;
  const body = await readBody(request);
  const error = bodyError(body);
  if (error !== null) return error;
  const parsed = SaveCredentialRequestSchema.safeParse(body);
  if (!parsed.success)
    return apiError(400, "invalid_request", "The key is not valid.", {
      issues: issues(parsed.error),
    });
  const opened = await ensuredSession(request, deps);
  if (opened instanceof Response) return opened;
  const { app, session, headers } = opened;
  try {
    const values = Object.fromEntries(
      Object.entries(parsed.data.values).filter(
        (entry): entry is [string, string] => typeof entry[1] === "string",
      ),
    );
    const saved = await saveCredential(deps.store(app), {
      workspaceId: session.workspaceId,
      actorId: session.userId,
      providerId: parsed.data.providerId,
      label: parsed.data.label,
      values,
    });
    return Response.json(saved, { status: 201, headers: { ...NO_STORE, ...headers } });
  } catch (failure) {
    return storeError(failure);
  }
}

export async function handleDeleteCredential(
  request: Request,
  credentialId: string,
  deps: ModelSettingsDeps,
) {
  if (!isByokEnabled(deps.env, deps.flags)) return off();
  const guard = guardMutation(request);
  if (guard !== null) return guard;
  const { app, session } = await existingSession(request, deps);
  if (session === null || !z.uuid().safeParse(credentialId).success) return off();
  try {
    if (!(await deleteCredential(deps.store(app), session, credentialId))) return off();
  } catch (failure) {
    return storeError(failure);
  }
  return Response.json({ deleted: true }, { headers: NO_STORE });
}

export async function handleTestCredential(
  request: Request,
  credentialId: string,
  deps: ModelSettingsDeps,
) {
  if (!isByokEnabled(deps.env, deps.flags)) return off();
  const guard = guardMutation(request);
  if (guard !== null) return guard;
  const { app, session } = await existingSession(request, deps);
  if (session === null || !z.uuid().safeParse(credentialId).success) return off();
  try {
    return Response.json(
      { check: await testCredential(deps.store(app), session, credentialId) },
      { headers: NO_STORE },
    );
  } catch (failure) {
    return storeError(failure);
  }
}

export async function handleSetRoles(request: Request, deps: ModelSettingsDeps) {
  if (!isByokEnabled(deps.env, deps.flags)) return off();
  const guard = guardMutation(request);
  if (guard !== null) return guard;
  const body = await readBody(request);
  const error = bodyError(body);
  if (error !== null) return error;
  const parsed = RoleAssignmentsRequestSchema.safeParse(body);
  if (!parsed.success)
    return apiError(400, "invalid_request", "The model settings are not valid.", {
      issues: issues(parsed.error),
    });
  const opened = await ensuredSession(request, deps);
  if (opened instanceof Response) return opened;
  const { app, session, headers } = opened;
  const store = deps.store(app);
  try {
    await saveModelSettings(store, session, parsed.data);
  } catch (failure) {
    if (failure instanceof ModelCredentialError && failure.code === "not_found")
      return apiError(400, "invalid_request", "Unknown credential.");
    return storeError(failure);
  }
  return Response.json(await modelsOverview(store, session, deps.now?.() ?? new Date()), {
    headers: { ...NO_STORE, ...headers },
  });
}
