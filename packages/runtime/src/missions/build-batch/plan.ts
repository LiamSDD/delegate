import { CAPABILITIES } from "@delegate/policy";

import { type PlanStep } from "../../events";

export const BUILD_BATCH_STEP_IDS = ["queue", "dispatch", "settle"] as const;

export const BUILD_BATCH_CAPABILITIES = [CAPABILITIES.artifactWrite] as const;

export const BUILD_BATCH_PLANNING_HINTS =
  "A fixed chain: queue every chosen suggestion with a durable position, start one code build per item in position order whenever a build slot is free (an item that cannot start yet waits, for at most 24 hours), and settle each item with its child build's outcome.";

export function buildBatchPlan(): PlanStep[] {
  const [queue, dispatch, settle] = BUILD_BATCH_STEP_IDS;
  const artifact = [...BUILD_BATCH_CAPABILITIES];
  return [
    {
      id: queue,
      role: "analyst",
      objective: "Queue every chosen suggestion once, with positions 1 to N in the order given.",
      inputs: [],
      capabilities: artifact,
      acceptance: ["Each item has exactly one queue position"],
      budgetShare: 0.1,
    },
    {
      id: dispatch,
      role: "engineer",
      objective:
        "Start one code build per queued item in position order; an item that cannot start yet waits for a slot, and one still waiting after 24 hours expires.",
      inputs: [queue],
      capabilities: artifact,
      acceptance: ["No item fails because a build slot was busy; it waits or expires"],
      budgetShare: 0.8,
    },
    {
      id: settle,
      role: "editor",
      objective: "Record every item's outcome in the batch report.",
      inputs: [dispatch],
      capabilities: artifact,
      acceptance: ["Every item is verified, partial, failed or expired"],
      budgetShare: 0.1,
    },
  ];
}
