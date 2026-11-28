import { CAPABILITIES } from "@delegate/policy";
import { STUDIO_EMBED_STEP_IDS } from "@delegate/studio";

import { type PlanStep } from "../../events";

export const STUDIO_EMBED_CAPABILITIES = [
  CAPABILITIES.artifactWrite,
  CAPABILITIES.sitePublish,
] as const;

export const STUDIO_EMBED_PLANNING_HINTS =
  "A fixed chain: collect the exact files of a static build, run the public safety scan on those bytes in code, ask a person to approve them, then activate the embed on the separate public origin.";

export function studioEmbedPlan(): PlanStep[] {
  const ids = STUDIO_EMBED_STEP_IDS;
  return [
    {
      id: ids.collect,
      role: "critic",
      objective:
        "Collect the exact files the embed would serve: a kit version recompiled and checked against its stored hashes, or the stored static build of a Vite version.",
      inputs: [],
      capabilities: [CAPABILITIES.artifactWrite],
      acceptance: ["Only a static build is collected; a server build is refused before any scan"],
      budgetShare: 0.1,
    },
    {
      id: ids.scan,
      role: "critic",
      objective: "Run the deterministic public safety scan on the collected bytes.",
      inputs: [ids.collect],
      capabilities: [CAPABILITIES.artifactWrite],
      acceptance: ["A scan verdict bound to the embed and the output hash is recorded"],
      budgetShare: 0.3,
    },
    {
      id: ids.approve,
      role: "editor",
      objective:
        "Show the files, the listed sites and the public address, and wait for a person's decision bound to the output hash.",
      inputs: [ids.scan],
      capabilities: [CAPABILITIES.artifactWrite],
      acceptance: ["Nothing is activated without a person's approval of these exact bytes"],
      budgetShare: 0.1,
    },
    {
      id: ids.activate,
      role: "editor",
      objective:
        "Store the approved snapshot through the database function, which re-checks the scan and the approval.",
      inputs: [ids.approve],
      capabilities: [CAPABILITIES.sitePublish, CAPABILITIES.artifactWrite],
      acceptance: ["The activated hash equals the scanned and approved hash"],
      budgetShare: 0.5,
    },
  ];
}
