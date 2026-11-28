import { CAPABILITIES } from "@delegate/policy";
import { CODE_STEP_IDS } from "@delegate/studio";

import { type PlanStep } from "../../events";

export const STUDIO_CODE_CAPABILITIES = [
  CAPABILITIES.artifactWrite,
  CAPABILITIES.sandboxRead,
  CAPABILITIES.sandboxWrite,
  CAPABILITIES.sandboxExec,
] as const;

export const STUDIO_CODE_PLANNING_HINTS =
  "A fixed chain (experimental code tier): plan the files of a vetted, pinned template, write one file per model call, install, type-check, build and test the project in an isolated sandbox with install scripts disabled, fix only the files the compiler and tests name for at most three rounds, then commit an immutable code version.";

export function studioCodePlan(): PlanStep[] {
  const [plan, write, verify, fix, finalise] = CODE_STEP_IDS;
  const artifact = [CAPABILITIES.artifactWrite];
  const sandbox = [CAPABILITIES.sandboxWrite, CAPABILITIES.sandboxExec, CAPABILITIES.sandboxRead];
  return [
    {
      id: plan,
      role: "analyst",
      objective:
        "Choose the template and list the files to write, each with its purpose, within the template's writable folders; say what the template cannot do.",
      inputs: [],
      capabilities: artifact,
      acceptance: ["Only template ids and writable paths are accepted"],
      budgetShare: 0.08,
    },
    {
      id: write,
      role: "builder",
      objective:
        "Write one file per model call against the plan; a file no model could write keeps the template's default.",
      inputs: [plan],
      capabilities: artifact,
      acceptance: ["Every planned file is written by a model or keeps a labelled default"],
      budgetShare: 0.47,
    },
    {
      id: verify,
      role: "engineer",
      objective:
        "Install the pinned dependencies with scripts disabled, type-check, build and test the project in the sandbox, and record each step's exit code and diagnostics.",
      inputs: [write],
      capabilities: sandbox,
      acceptance: ["The verdict comes from the sandbox's exit codes, never from a model"],
      budgetShare: 0.2,
    },
    {
      id: fix,
      role: "builder",
      objective:
        "Rewrite only the files named by compiler, build or test diagnostics, at most three rounds, re-verifying after each.",
      inputs: [verify],
      capabilities: [...artifact, ...sandbox],
      acceptance: ["Open diagnostics are shown, never hidden"],
      budgetShare: 0.2,
    },
    {
      id: finalise,
      role: "editor",
      objective:
        "Commit the version with its source hash and build hash, and keep the last version that built.",
      inputs: [fix],
      capabilities: artifact,
      acceptance: ["The committed source hash equals the files the sandbox verified"],
      budgetShare: 0.05,
    },
  ];
}
