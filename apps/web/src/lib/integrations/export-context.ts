import {
  DELEGATE_TOKEN_PLACEHOLDER,
  type ExportAgent,
  type ExportContext,
  type ExportMission,
} from "@delegate/interop/export";
import { MISSIONS } from "@delegate/runtime";
import { MISSION_INPUT_RULES } from "@delegate/sdk/contract";

import { AUTOPILOT_MISSION, RUNNABLE_MISSION_IDS } from "@/lib/m2-contract";

export const PUBLIC_SITE_ORIGIN = "https://delegate-beryl.vercel.app";

const AUTOPILOT_DESCRIPTION =
  "Hand Delegate a goal and let it carry the work through: a goal brief first, then the top actions as child runs, each with its own approvals.";

export const EXPORT_MISSIONS: readonly ExportMission[] = [
  ...RUNNABLE_MISSION_IDS.map((id) => ({
    id,
    title: MISSIONS[id].title,
    description: MISSIONS[id].description,
    required: MISSION_INPUT_RULES[id].required,
    optional: MISSION_INPUT_RULES[id].optional,
  })),
  {
    id: AUTOPILOT_MISSION,
    title: MISSION_INPUT_RULES.autopilot.title,
    description: AUTOPILOT_DESCRIPTION,
    required: MISSION_INPUT_RULES.autopilot.required,
    optional: MISSION_INPUT_RULES.autopilot.optional,
  },
];

export function exportContext(origin: string, agent?: ExportAgent): ExportContext {
  return {
    origin,
    missions: EXPORT_MISSIONS,
    tokenPlaceholder: DELEGATE_TOKEN_PLACEHOLDER,
    ...(agent === undefined ? {} : { agent }),
  };
}
