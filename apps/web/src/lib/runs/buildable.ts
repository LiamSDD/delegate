import { goalAsksForProduct, type PlanStep } from "@delegate/runtime";

const BUILD_NODE_KINDS: ReadonlySet<string> = new Set(["studio", "studio-code"]);

export function isBuildableStep(
  missionId: string,
  step: Pick<PlanStep, "objective">,
  nodeKind?: string,
): boolean {
  if (missionId === "autopilot") return nodeKind !== undefined && BUILD_NODE_KINDS.has(nodeKind);
  if (missionId === "custom-goal") return goalAsksForProduct(step.objective);
  return false;
}
