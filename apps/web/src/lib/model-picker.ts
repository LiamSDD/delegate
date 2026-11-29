import {
  EFFORT_LABELS,
  EffortLevelSchema,
  MODEL_ROLES,
  modelDisplayName,
  modelParameters,
  type CatalogProvider,
  type EffortLevel,
  type EffortParameter,
  type ModelRole,
  type ProviderCatalog,
} from "@delegate/runtime/catalog";
import { z } from "zod";

import {
  CREDENTIAL_STATUS_TEXT,
  DEFAULT_MODEL_SETTINGS,
  orderedProviders,
  type CheckLike,
  type SettingsFields,
} from "./models-settings";

const CREDENTIAL_STATUSES = [
  "valid",
  "invalid",
  "no_credit",
  "needs_field",
  "unreachable",
] as const;

const AssignmentSchema = z.object({
  credentialId: z.string(),
  model: z.string(),
  effort: EffortLevelSchema.nullable().default(null),
  contextWindow: z.number().int().positive().nullable().optional(),
  supportsTools: z.boolean().optional(),
});

export const PickerOverviewSchema = z.object({
  credentials: z.array(
    z.object({
      id: z.string(),
      providerId: z.string(),
      label: z.string(),
      keyTail: z.string(),
      expiresAt: z.string().nullable(),
      lastStatus: z.enum(CREDENTIAL_STATUSES).nullable(),
    }),
  ),
  roles: z.object({
    planner: z.array(AssignmentSchema),
    worker: z.array(AssignmentSchema),
    fast: z.array(AssignmentSchema),
  }),
  settings: z
    .object({
      fallbackToFree: z.boolean(),
      useFreeModels: z.boolean(),
      runCapUsd: z.number(),
      monthCapUsd: z.number(),
      unpricedTokenCap: z.number(),
      monthSpentUsd: z.number(),
    })
    .nullable(),
});

export interface PickerCredential {
  id: string;
  providerId: string;
  label: string;
  keyTail: string;
  expiresAt: string | null;
  lastStatus: CheckLike["status"] | null;
}

export interface PickerAssignment {
  credentialId: string;
  model: string;
  effort: EffortLevel | null;
  contextWindow?: number | null | undefined;
  supportsTools?: boolean | undefined;
}

export type PickerRoles = Record<ModelRole, PickerAssignment[]>;

export interface PickerOverview {
  credentials: PickerCredential[];
  roles: PickerRoles;
  settings: (SettingsFields & { monthSpentUsd: number }) | null;
}

export interface ReadyModel {
  key: string;
  credentialId: string;
  providerId: string;
  model: string;
  displayName: string;
  shortcut: number | null;
}

export interface ReadyGroup {
  credential: PickerCredential;
  providerName: string;
  failed: boolean;
  statusText: string | null;
  models: ReadyModel[];
}

export type PickerChoice =
  | { kind: "free" }
  | {
      kind: "model";
      credentialId: string;
      providerId: string;
      model: string;
      displayName: string;
      effort: EffortLevel | null;
      effortParameter: EffortParameter | undefined;
      mixed: boolean;
    };

export interface EffortOption {
  level: EffortLevel;
  label: string;
  isDefault: boolean;
  checked: boolean;
}

export interface MoreModelGroup {
  provider: CatalogProvider;
  models: { id: string; displayName: string }[];
}

export const MAX_SHORTCUT = 9;

const PRIMARY_ORDER: readonly ModelRole[] = ["worker", "planner", "fast"];

const sameModel = (a: { credentialId: string; model: string }, b: typeof a) =>
  a.credentialId === b.credentialId && a.model === b.model;

function providerOf(catalog: ProviderCatalog, providerId: string): CatalogProvider | undefined {
  return catalog.providers.find((provider) => provider.id === providerId);
}

export function readyGroups(overview: PickerOverview, catalog: ProviderCatalog): ReadyGroup[] {
  let next = 1;
  return overview.credentials.map((credential) => {
    const provider = providerOf(catalog, credential.providerId);
    const assigned = PRIMARY_ORDER.flatMap((role) => overview.roles[role])
      .filter((entry) => entry.credentialId === credential.id)
      .map((entry) => entry.model);
    const ids = [
      ...new Set([...(provider?.defaultModels ?? []).map((model) => model.id), ...assigned]),
    ];
    const failed = credential.lastStatus !== null && credential.lastStatus !== "valid";
    return {
      credential,
      providerName: provider?.name ?? credential.providerId,
      failed,
      statusText:
        failed && credential.lastStatus !== null
          ? CREDENTIAL_STATUS_TEXT[credential.lastStatus]
          : null,
      models: ids.map((model) => {
        const shortcut = next <= MAX_SHORTCUT ? next : null;
        next += 1;
        return {
          key: `${credential.id}:${model}`,
          credentialId: credential.id,
          providerId: credential.providerId,
          model,
          displayName: provider === undefined ? model : modelDisplayName(provider, model),
          shortcut,
        };
      }),
    };
  });
}

export function currentChoice(overview: PickerOverview, catalog: ProviderCatalog): PickerChoice {
  if (overview.settings?.useFreeModels === true) return { kind: "free" };
  const primary = PRIMARY_ORDER.map((role) => overview.roles[role][0]).find(
    (entry) => entry !== undefined,
  );
  if (primary === undefined) return { kind: "free" };
  const credential = overview.credentials.find((row) => row.id === primary.credentialId);
  const provider =
    credential === undefined ? undefined : providerOf(catalog, credential.providerId);
  if (credential === undefined || provider === undefined) return { kind: "free" };
  const mixed = MODEL_ROLES.some((role) => {
    const entries = overview.roles[role];
    const first = entries[0];
    return entries.length !== 1 || first === undefined || !sameModel(first, primary);
  });
  return {
    kind: "model",
    credentialId: primary.credentialId,
    providerId: provider.id,
    model: primary.model,
    displayName: modelDisplayName(provider, primary.model),
    effort: primary.effort,
    effortParameter: modelParameters(provider, primary.model).effort,
    mixed,
  };
}

export function effectiveEffort(choice: PickerChoice): EffortLevel | null {
  if (choice.kind === "free" || choice.effortParameter === undefined) return null;
  return choice.effort !== null && choice.effortParameter.levels.includes(choice.effort)
    ? choice.effort
    : choice.effortParameter.default;
}

export function triggerLabel(choice: PickerChoice): string {
  if (choice.kind === "free") return "Free models";
  const effort = effectiveEffort(choice);
  return effort === null ? choice.displayName : `${choice.displayName} · ${EFFORT_LABELS[effort]}`;
}

export function effortOptions(choice: PickerChoice): EffortOption[] {
  if (choice.kind === "free" || choice.effortParameter === undefined) return [];
  const parameter = choice.effortParameter;
  const current = effectiveEffort(choice);
  return parameter.levels.map((level) => ({
    level,
    label: EFFORT_LABELS[level],
    isDefault: level === parameter.default,
    checked: level === current,
  }));
}

export interface PickerRequestBody extends SettingsFields {
  roles: PickerRoles;
}

function settingsOf(overview: PickerOverview): SettingsFields {
  const source = overview.settings ?? DEFAULT_MODEL_SETTINGS;
  return {
    fallbackToFree: source.fallbackToFree,
    useFreeModels: source.useFreeModels,
    runCapUsd: source.runCapUsd,
    monthCapUsd: source.monthCapUsd,
    unpricedTokenCap: source.unpricedTokenCap,
  };
}

const copyRoles = (roles: PickerRoles): PickerRoles => ({
  planner: roles.planner.map((entry) => ({ ...entry })),
  worker: roles.worker.map((entry) => ({ ...entry })),
  fast: roles.fast.map((entry) => ({ ...entry })),
});

export function chooseModelBody(
  overview: PickerOverview,
  catalog: ProviderCatalog,
  target: { credentialId: string; model: string; providerId?: string },
): PickerRequestBody {
  const providerId =
    target.providerId ??
    overview.credentials.find((row) => row.id === target.credentialId)?.providerId;
  const provider = providerId === undefined ? undefined : providerOf(catalog, providerId);
  const choice = currentChoice(overview, catalog);
  const carried = choice.kind === "model" ? choice.effort : null;
  const levels =
    provider === undefined ? [] : (modelParameters(provider, target.model).effort?.levels ?? []);
  const effort = carried !== null && levels.includes(carried) ? carried : null;
  const anyRole = PRIMARY_ORDER.flatMap((role) => overview.roles[role]).find((entry) =>
    sameModel(entry, target),
  );
  const entry = (role: ModelRole): PickerAssignment => {
    const kept = overview.roles[role].find((saved) => sameModel(saved, target)) ?? anyRole;
    return {
      credentialId: target.credentialId,
      model: target.model,
      effort,
      ...(kept?.contextWindow === undefined ? {} : { contextWindow: kept.contextWindow }),
      ...(kept?.supportsTools === undefined ? {} : { supportsTools: kept.supportsTools }),
    };
  };
  return {
    ...settingsOf(overview),
    roles: { planner: [entry("planner")], worker: [entry("worker")], fast: [entry("fast")] },
    useFreeModels: false,
  };
}

export function freeModelsBody(overview: PickerOverview): PickerRequestBody {
  return { ...settingsOf(overview), roles: copyRoles(overview.roles), useFreeModels: true };
}

export function effortBody(
  overview: PickerOverview,
  choice: PickerChoice,
  level: EffortLevel,
): PickerRequestBody {
  const roles = copyRoles(overview.roles);
  if (choice.kind === "model")
    for (const role of MODEL_ROLES)
      roles[role] = roles[role].map((entry) =>
        sameModel(entry, choice) ? { ...entry, effort: level } : entry,
      );
  return { ...settingsOf(overview), roles, useFreeModels: false };
}

export function moreModelGroups(catalog: ProviderCatalog): MoreModelGroup[] {
  return orderedProviders(catalog).map((provider) => ({
    provider,
    models: provider.defaultModels.map((model) => ({
      id: model.id,
      displayName: model.displayName,
    })),
  }));
}

export function credentialForProvider(
  overview: PickerOverview,
  providerId: string,
): PickerCredential | undefined {
  const rows = overview.credentials.filter((row) => row.providerId === providerId);
  return (
    rows.find((row) => row.lastStatus === "valid") ??
    rows.find((row) => row.lastStatus === null) ??
    rows[0]
  );
}

export function providerName(catalog: ProviderCatalog, providerId: string): string {
  return providerOf(catalog, providerId)?.name ?? providerId;
}

export function applyBody(overview: PickerOverview, body: PickerRequestBody): PickerOverview {
  const { roles, ...fields } = body;
  return {
    ...overview,
    roles: copyRoles(roles),
    settings: {
      monthSpentUsd: overview.settings?.monthSpentUsd ?? DEFAULT_MODEL_SETTINGS.monthSpentUsd,
      ...fields,
    },
  };
}

export type AssignedModel =
  | { kind: "free" }
  | {
      kind: "own";
      credentialId: string;
      providerId: string;
      model: string;
      effort?: EffortLevel | undefined;
    };

export function overviewFor(overview: PickerOverview, assigned: AssignedModel): PickerOverview {
  const settings = overview.settings ?? { ...DEFAULT_MODEL_SETTINGS };
  if (assigned.kind === "free")
    return { ...overview, settings: { ...settings, useFreeModels: true } };
  const entry: PickerAssignment = {
    credentialId: assigned.credentialId,
    model: assigned.model,
    effort: assigned.effort ?? null,
  };
  return {
    ...overview,
    roles: { planner: [{ ...entry }], worker: [{ ...entry }], fast: [{ ...entry }] },
    settings: { ...settings, useFreeModels: false },
  };
}

export function assignedFromBody(overview: PickerOverview, body: PickerRequestBody): AssignedModel {
  const entry = body.roles.worker[0] ?? body.roles.planner[0] ?? body.roles.fast[0];
  if (body.useFreeModels || entry === undefined) return { kind: "free" };
  const credential = overview.credentials.find((row) => row.id === entry.credentialId);
  if (credential === undefined) return { kind: "free" };
  return {
    kind: "own",
    credentialId: entry.credentialId,
    providerId: credential.providerId,
    model: entry.model,
    ...(entry.effort === null ? {} : { effort: entry.effort }),
  };
}
