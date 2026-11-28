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
  enabled: false,
  sharing: false,
  pullRequests: false,
  aiGateway: false,
  queueContinuation: false,
  codeTier: false,
  fullStack: false,
  publicLinks: false,
};

export type StudioFeature =
  | "enabled"
  | "sharing"
  | "pullRequests"
  | "aiGateway"
  | "queueContinuation"
  | "codeTier"
  | "fullStack"
  | "publicLinks";

export interface StudioEnv {
  NODE_ENV?: string | undefined;
  DELEGATE_STUDIO?: string | undefined;
}

export function isStudioEnabled(
  env: StudioEnv,
  feature: StudioFeature = "enabled",
  flags: Readonly<Record<StudioFeature, boolean>> = STUDIO,
): boolean {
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

export const CODE_TIER_FOR_GUESTS = false;

export type CodeTierAudience = "owner" | "connected" | "guest";

export interface CodeGuestsEnv {
  NODE_ENV?: string | undefined;
  DELEGATE_STUDIO_CODE_GUESTS?: string | undefined;
}

export function codeTierGuestFlags(env: CodeGuestsEnv): { guests: boolean } {
  return {
    guests:
      CODE_TIER_FOR_GUESTS ||
      (env.DELEGATE_STUDIO_CODE_GUESTS === "1" && env.NODE_ENV !== "production"),
  };
}

export function isCodeTierOpenTo(
  tier: CodeTierAudience,
  flags: { guests: boolean } = { guests: CODE_TIER_FOR_GUESTS },
): boolean {
  return tier !== "guest" || flags.guests;
}
