import { CAPABILITIES } from "@delegate/policy";
import { STUDIO_STEP_IDS, type StudioInput } from "@delegate/studio";

import { type PlanStep } from "../../events";

export const STUDIO_CAPABILITIES = [CAPABILITIES.artifactWrite] as const;

export const STUDIO_PLANNING_HINTS =
  "A fixed chain: scaffold in code and read the request, compose the structure from the kit catalogue, fill one block per model call, check the compiled output in code, re-fill only failing blocks at most twice, then commit an immutable version.";

export function studioPlan(mode: StudioInput["mode"]): PlanStep[] {
  const ids = STUDIO_STEP_IDS;
  const write = [CAPABILITIES.artifactWrite];
  return [
    {
      id: ids.brief,
      role: "analyst",
      objective:
        mode === "create"
          ? "Start from the scaffold the endpoint committed as version 0, then turn the request into a typed product brief with requirements and an honest list of what is out of scope."
          : mode === "branch"
            ? "Load the version to branch from, in this workspace, as the start of the new project."
            : "Load the parent version and read the change request; direct edits are applied as they are.",
      inputs: [],
      capabilities: write,
      acceptance: ["A valid scaffold or parent version exists before any model call"],
      budgetShare: 0.06,
    },
    {
      id: ids.compose,
      role: "builder",
      objective:
        mode === "create"
          ? "Choose pages, blocks and variants from the kit catalogue for every requirement."
          : mode === "branch"
            ? "Carry the source version's content into the new project unchanged."
            : "Turn the change request into at most twelve typed operations on the project.",
      inputs: [ids.brief],
      capabilities: write,
      acceptance: ["Only catalogue block ids and typed operations are accepted"],
      budgetShare: 0.14,
    },
    {
      id: ids.fill,
      role: "builder",
      objective:
        "Write the content of each new or changed block, one block per model call, against that block's slot schema.",
      inputs: [ids.compose],
      capabilities: write,
      acceptance: ["Every block is filled by a model or keeps its labelled default"],
      budgetShare: 0.5,
    },
    {
      id: ids.check,
      role: "critic",
      objective:
        "Compile the project and run the deterministic checks on the exact output: structure, links, accessibility, requirement coverage and safety.",
      inputs: [ids.fill],
      capabilities: write,
      acceptance: ["A check report with evidence is recorded"],
      budgetShare: 0.02,
    },
    {
      id: ids.fix,
      role: "editor",
      objective: "Re-fill only the blocks named by failing checks, at most twice.",
      inputs: [ids.check],
      capabilities: write,
      acceptance: ["Remaining failures are listed, never hidden"],
      budgetShare: 0.26,
    },
    {
      id: ids.finalise,
      role: "editor",
      objective: "Commit the immutable version with its hashes, fill sources and check summary.",
      inputs: [ids.fix],
      capabilities: write,
      acceptance: ["The version's spec hash equals the hash rebuilt from the run's units"],
      budgetShare: 0.02,
    },
  ];
}
