import { isFakeRunnerEnabled, isStudioEnabled, type FlagEnv, type StudioEnv } from "@/flags";

export type StudioPageMode = "off" | "building" | "live";

export function studioPageMode(env: StudioEnv & FlagEnv, ready: boolean): StudioPageMode {
  if (!isStudioEnabled(env)) return "off";
  if (ready || isFakeRunnerEnabled(env)) return "live";
  return "building";
}
