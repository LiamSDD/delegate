import { CAPABILITIES } from "@delegate/policy";
import { STUDIO_SHIP_STEP_IDS } from "@delegate/studio";

import { type PlanStep } from "../../events";

export const STUDIO_SHIP_CAPABILITIES = [
  CAPABILITIES.artifactWrite,
  CAPABILITIES.sitePublish,
  CAPABILITIES.repoWrite,
] as const;

export const STUDIO_SHIP_PLANNING_HINTS =
  "A fixed chain: recompile the version and run the publish gate in code, ask a human to approve the exact bytes, then publish the share link or open the pull request from those pinned bytes.";

export function studioShipPlan(): PlanStep[] {
  const ids = STUDIO_SHIP_STEP_IDS;
  return [
    {
      id: ids.gate,
      role: "critic",
      objective:
        "Recompile the stored version, confirm its hashes, run the deterministic checks and the publish gate, and pin every file by SHA-256.",
      inputs: [],
      capabilities: [CAPABILITIES.artifactWrite],
      acceptance: ["A publish verdict and the pinned file list are recorded"],
      budgetShare: 0.2,
    },
    {
      id: ids.approve,
      role: "editor",
      objective:
        "Show the verdict, the pages, the outbound links and the expiry or target repository, and wait for a human decision bound to the spec hash.",
      inputs: [ids.gate],
      capabilities: [CAPABILITIES.artifactWrite],
      acceptance: ["Nothing is published without an approval of these exact bytes"],
      budgetShare: 0.1,
    },
    {
      id: ids.deliver,
      role: "editor",
      objective:
        "Publish the share link, or build the commit from the pinned bytes and open the pull request through the GitHub App.",
      inputs: [ids.approve],
      capabilities: [CAPABILITIES.sitePublish, CAPABILITIES.repoWrite, CAPABILITIES.artifactWrite],
      acceptance: ["The shipped hashes equal the approved hashes"],
      budgetShare: 0.7,
    },
  ];
}
