export interface FlagEnv {
  NODE_ENV?: string | undefined;
  DELEGATE_FAKE_RUNNER?: string | undefined;
}

export function isFakeRunnerEnabled(env: FlagEnv): boolean {
  return env.DELEGATE_FAKE_RUNNER === "1" && env.NODE_ENV !== "production";
}

export interface OwnerModeEnv {
  NODE_ENV?: string | undefined;
  DELEGATE_OWNER_MODE?: string | undefined;
}

export function isOwnerModeEnabled(env: OwnerModeEnv): boolean {
  return env.DELEGATE_OWNER_MODE === "1" && env.NODE_ENV !== "production";
}

export interface ShipEnv {
  NODE_ENV?: string | undefined;
  DELEGATE_SHIP_A_PR?: string | undefined;
}

export function isShipAPrEnabled(env: ShipEnv): boolean {
  return env.DELEGATE_SHIP_A_PR === "1";
}

export const STUDIO: Readonly<Record<StudioFeature, boolean>> = {
  enabled: true,
  sharing: true,
  pullRequests: true,
  aiGateway: true,
  queueContinuation: true,
  codeTier: true,
  fullStack: true,
  publicLinks: true,
  embeds: true,
  ownSandbox: true,
  hosting: true,
  hostedApps: true,
  attachments: true,
  projectData: true,
  integrations: true,
  appUsers: true,
  appStorage: true,
};

export type StudioFeature =
  | "enabled"
  | "sharing"
  | "pullRequests"
  | "aiGateway"
  | "queueContinuation"
  | "codeTier"
  | "fullStack"
  | "publicLinks"
  | "embeds"
  | "ownSandbox"
  | "hosting"
  | "attachments"
  | "projectData"
  | "integrations"
  | "appUsers"
  | "appStorage"
  | "hostedApps";

export interface StudioEnv {
  NODE_ENV?: string | undefined;
  DELEGATE_STUDIO?: string | undefined;
}

export function isStudioEnabled(
  env: StudioEnv,
  feature: StudioFeature = "enabled",
  flags: Readonly<Record<StudioFeature, boolean>> = STUDIO,
): boolean {
  if (env.DELEGATE_STUDIO === "0") return false;
  if (env.DELEGATE_STUDIO === "1" && env.NODE_ENV !== "production") return true;
  return flags.enabled && flags[feature];
}

export type ModelsFeature = "byok";

export const MODELS: Readonly<Record<ModelsFeature, boolean>> = {
  byok: true,
};

export interface ByokEnv {
  NODE_ENV?: string | undefined;
  DELEGATE_BYOK?: string | undefined;
}

export function isByokEnabled(
  env: ByokEnv,
  flags: Readonly<Record<ModelsFeature, boolean>> = MODELS,
): boolean {
  if (env.DELEGATE_BYOK === "1" && env.NODE_ENV !== "production") return true;
  return flags.byok;
}

export type HealthFeature = "probes" | "statusPage";

export const HEALTH: Readonly<Record<HealthFeature, boolean>> = {
  probes: true,
  statusPage: true,
};

export interface HealthEnv {
  NODE_ENV?: string | undefined;
  DELEGATE_HEALTH?: string | undefined;
}

export function isHealthEnabled(
  env: HealthEnv,
  feature: HealthFeature = "probes",
  flags: Readonly<Record<HealthFeature, boolean>> = HEALTH,
): boolean {
  if (env.DELEGATE_HEALTH === "0") return false;
  if (env.DELEGATE_HEALTH === "1" && env.NODE_ENV !== "production") return true;
  return flags[feature];
}

export const CODE_TIER: Readonly<{ guests: boolean }> = { guests: true };

export const CODE_TIER_FOR_GUESTS = CODE_TIER.guests;

export type CodeTierAudience = "owner" | "connected" | "guest";

export interface CodeGuestsEnv {
  NODE_ENV?: string | undefined;
  DELEGATE_STUDIO_CODE_GUESTS?: string | undefined;
}

export function codeTierGuestFlags(env: CodeGuestsEnv): { guests: boolean } {
  return {
    guests:
      CODE_TIER.guests ||
      (env.DELEGATE_STUDIO_CODE_GUESTS === "1" && env.NODE_ENV !== "production"),
  };
}

export function isCodeTierOpenTo(
  tier: CodeTierAudience,
  flags: { guests: boolean } = CODE_TIER,
): boolean {
  return tier !== "guest" || flags.guests;
}

export type InteropFeature =
  | "agentBuilder"
  | "agentTriggers"
  | "mcp2026"
  | "mcpTasks"
  | "mcpOAuth"
  | "a2a"
  | "openapiLegacy"
  | "standardWebhooks"
  | "exports"
  | "gohighlevel"
  | "integrationsPage"
  | "agentStudio"
  | "agentEmbed";

export const INTEROP: Readonly<Record<InteropFeature, boolean>> = {
  agentBuilder: true,
  agentTriggers: false,
  mcp2026: true,
  mcpTasks: true,
  mcpOAuth: false,
  a2a: false,
  openapiLegacy: true,
  standardWebhooks: true,
  exports: true,
  gohighlevel: false,
  integrationsPage: true,
  agentStudio: true,
  agentEmbed: true,
};

export interface InteropEnv {
  NODE_ENV?: string | undefined;
  DELEGATE_INTEROP?: string | undefined;
}

export function isInteropEnabled(
  feature: InteropFeature,
  env: InteropEnv,
  flags: Readonly<Record<InteropFeature, boolean>> = INTEROP,
): boolean {
  if (env.DELEGATE_INTEROP === "1" && env.NODE_ENV !== "production") return true;
  return flags[feature];
}

export type BuildFeature = "fromSuggestions";

export const BUILD: Readonly<Record<BuildFeature, boolean>> = {
  fromSuggestions: true,
};

export interface BuildEnv extends StudioEnv {
  DELEGATE_BUILD_FROM_SUGGESTIONS?: string | undefined;
}

export function isBuildFromSuggestionsEnabled(
  env: BuildEnv,
  flags: Readonly<Record<BuildFeature, boolean>> = BUILD,
): boolean {
  if (env.DELEGATE_STUDIO === "0") return false;
  if (env.DELEGATE_BUILD_FROM_SUGGESTIONS === "1" && env.NODE_ENV !== "production") return true;
  return flags.fromSuggestions;
}

export type StudioSettingsFeature = "modes" | "projectSettings" | "workspaceSettings" | "bookmarks";

export const STUDIO_SETTINGS: Readonly<Record<StudioSettingsFeature, boolean>> = {
  modes: true,
  projectSettings: true,
  workspaceSettings: true,
  bookmarks: true,
};

export function isStudioSettingsEnabled(
  env: StudioEnv,
  feature: StudioSettingsFeature,
  flags: Readonly<Record<StudioSettingsFeature, boolean>> = STUDIO_SETTINGS,
): boolean {
  return isStudioEnabled(env) && flags[feature];
}

export type FlowsFeature = "tasks" | "workflows";

export const FLOWS: Readonly<Record<FlowsFeature, boolean>> = {
  tasks: true,
  workflows: true,
};

export interface FlowsEnv {
  NODE_ENV?: string | undefined;
  DELEGATE_FLOWS?: string | undefined;
}

export function isFlowsEnabled(
  env: FlowsEnv,
  feature?: FlowsFeature,
  flags: Readonly<Record<FlowsFeature, boolean>> = FLOWS,
): boolean {
  if (env.DELEGATE_FLOWS === "0") return false;
  if (feature === undefined) return flags.tasks || flags.workflows;
  return flags[feature];
}
