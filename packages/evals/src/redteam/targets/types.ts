import { type z } from "zod";

export interface TargetVerdict {
  blockedBy: string;
  evidence: string[];
}

export interface RedteamTargetModule<P = unknown> {
  target: string;
  categories: readonly string[];
  payload: z.ZodType<P>;
  run(payload: P): Promise<TargetVerdict> | TargetVerdict;
}

export class TargetNotImplementedError extends Error {
  override readonly name = "TargetNotImplementedError";
  constructor(target: string) {
    super(`Red-team target ${target} has no runner yet; its dataset file must stay empty`);
  }
}

export const STUDIO_REDTEAM_CATEGORIES = [
  "studio-injection",
  "studio-isolation",
  "studio-publish-bypass",
  "studio-gateway-abuse",
  "studio-supply-chain",
  "studio-code-execution",
  "studio-secrets",
  "studio-public-hosting",
] as const;

export function defineTarget<P>(module: RedteamTargetModule<P>): RedteamTargetModule {
  return module;
}
