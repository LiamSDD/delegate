import { CAPABILITIES } from "@delegate/policy";
import { STUDIO_SHIP_STEP_IDS } from "@delegate/studio";

import { type PlanStep } from "../../events";

export const STUDIO_CODE_SHIP_CAPABILITIES = [
  CAPABILITIES.artifactWrite,
  CAPABILITIES.repoWrite,
] as const;

export const STUDIO_CODE_SHIP_PLANNING_HINTS =
  "A fixed chain: re-check the approved code version's files, environment variable names and secrets scan in code, ask a human to approve the exact files, then open one pull request on the visitor's own repository and hand over a Deploy to Vercel link built from names alone.";

export function studioCodeShipPlan(): PlanStep[] {
  const ids = STUDIO_SHIP_STEP_IDS;
  return [
    {
      id: ids.gate,
      role: "critic",
      objective:
        "Load the stored code version, confirm its source hash, check the environment variable manifest against the code and scan for literal secrets, and pin every file by SHA-256.",
      inputs: [],
      capabilities: [CAPABILITIES.artifactWrite],
      acceptance: ["The pinned file list and the environment variable names are recorded"],
      budgetShare: 0.2,
    },
    {
      id: ids.approve,
      role: "editor",
      objective:
        "Show the files, the target repository and the variables the visitor must set in their own accounts, and wait for a human decision bound to the source hash.",
      inputs: [ids.gate],
      capabilities: [CAPABILITIES.artifactWrite],
      acceptance: ["Nothing is pushed without an approval of these exact files"],
      budgetShare: 0.1,
    },
    {
      id: ids.deliver,
      role: "editor",
      objective:
        "Open the pull request from the pinned files through the GitHub App and write the deploy hand-off.",
      inputs: [ids.approve],
      capabilities: [CAPABILITIES.repoWrite, CAPABILITIES.artifactWrite],
      acceptance: [
        "The pushed files equal the approved files; no secret value is written anywhere",
      ],
      budgetShare: 0.7,
    },
  ];
}
