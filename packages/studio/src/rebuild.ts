import { settledUnits } from "./events";
import { applyOps, type OpIssue } from "./ops";
import { type ProjectSpec } from "./spec";

export interface RebuildResult {
  spec: ProjectSpec;
  units: number;
  skipped: OpIssue[];
}

export function rebuildSpec(
  base: ProjectSpec,
  events: readonly { type: string; payload: unknown }[],
): RebuildResult {
  let spec = base;
  const skipped: OpIssue[] = [];
  const units = settledUnits(events);
  for (const unit of units.values()) {
    const result = applyOps(spec, unit.ops);
    if (result.ok) spec = result.spec;
    else skipped.push(...result.issues);
  }
  return { spec, units: units.size, skipped };
}
