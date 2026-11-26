import { STUDIO_BUDGETS, STUDIO_LIMITS } from "./limits";

export interface PlannedCalls {
  mode: "create" | "change";
  fillUnits: number;
  composeCalls?: 1 | 2;
}

export function plannedModelCalls(plan: PlannedCalls): number {
  const structure = plan.mode === "create" ? 1 + (plan.composeCalls ?? 2) : 1;
  return structure + plan.fillUnits + STUDIO_BUDGETS[plan.mode].fixReserve;
}

export function fitsCallBudget(plan: PlannedCalls): boolean {
  return plannedModelCalls(plan) <= STUDIO_BUDGETS[plan.mode].modelCalls;
}

export const LARGEST_PLANS: readonly PlannedCalls[] = [
  { mode: "create", fillUnits: STUDIO_LIMITS.createBlocks, composeCalls: 2 },
  { mode: "change", fillUnits: STUDIO_LIMITS.opsPerChange },
];

export function callsLeftBeforeFixReserve(mode: "create" | "change", used: number): number {
  return Math.max(0, STUDIO_BUDGETS[mode].modelCalls - STUDIO_BUDGETS[mode].fixReserve - used);
}

export type SliceDecision = "continue" | "final";

export function sliceDecision(run: { yields: number; idleMs: number }): SliceDecision {
  if (run.yields >= STUDIO_BUDGETS.maxYields) return "final";
  return run.idleMs >= STUDIO_BUDGETS.finalSliceAfterIdleMs ? "final" : "continue";
}
