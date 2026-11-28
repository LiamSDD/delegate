import { CAPABILITIES } from "@delegate/policy";
import { STUDIO_PUBLIC_STEP_IDS } from "@delegate/studio";

import { type PlanStep } from "../../events";

export const STUDIO_PUBLIC_CAPABILITIES = [
  CAPABILITIES.artifactWrite,
  CAPABILITIES.sitePublish,
] as const;

export const STUDIO_PUBLIC_PLANNING_HINTS =
  "A fixed chain: recompile a kit version, run the checks, the publish gate and the public safety scan in code, ask the author to approve the exact bytes, then publish a 72-hour link on the separate public origin.";

export function studioPublicPlan(): PlanStep[] {
  const ids = STUDIO_PUBLIC_STEP_IDS;
  return [
    {
      id: ids.scan,
      role: "critic",
      objective:
        "Recompile the stored kit version, run the deterministic checks, the publish gate and the public safety scan on the exact bytes.",
      inputs: [],
      capabilities: [CAPABILITIES.artifactWrite],
      acceptance: ["A scan verdict bound to the spec and output hashes is recorded"],
      budgetShare: 0.3,
    },
    {
      id: ids.approve,
      role: "editor",
      objective:
        "Show the pages, the expiry and the banner, and wait for the author's decision bound to the output hash.",
      inputs: [ids.scan],
      capabilities: [CAPABILITIES.artifactWrite],
      acceptance: ["Nothing is published without the author's approval of these exact bytes"],
      budgetShare: 0.1,
    },
    {
      id: ids.publish,
      role: "editor",
      objective:
        "Publish the link on the public origin through the database function, which re-checks every limit.",
      inputs: [ids.approve],
      capabilities: [CAPABILITIES.sitePublish, CAPABILITIES.artifactWrite],
      acceptance: ["The published hashes equal the scanned and approved hashes"],
      budgetShare: 0.6,
    },
  ];
}
