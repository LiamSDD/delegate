import { settledUnits } from "./events";
import { type StudioInput } from "./mission";
import { applyOps, type OpIssue } from "./ops";
import { emptySpec, type ProjectSpec } from "./spec";

export interface RebuildResult {
  spec: ProjectSpec;
  units: number;
  skipped: OpIssue[];
}

interface LoggedEvent {
  type: string;
  payload: unknown;
}

export const BASE_SPEC_NAME = "Untitled project";
export const BASE_THEME_ID = "base";

export function createBaseSpec(input: { projectId: string; kitVersion: string }): ProjectSpec {
  return emptySpec({
    projectId: input.projectId,
    kitVersion: input.kitVersion,
    name: BASE_SPEC_NAME,
    themeId: BASE_THEME_ID,
  });
}

export function rehomeSpec(spec: ProjectSpec, projectId: string): ProjectSpec {
  return { ...spec, projectId };
}

function replay(
  base: ProjectSpec,
  events: readonly LoggedEvent[],
  keep: (kind: string) => boolean,
): RebuildResult {
  let spec = base;
  let applied = 0;
  const skipped: OpIssue[] = [];
  for (const unit of settledUnits(events).values()) {
    if (!keep(unit.kind)) continue;
    applied += 1;
    const result = applyOps(spec, unit.ops);
    if (result.ok) spec = result.spec;
    else skipped.push(...result.issues);
  }
  return { spec, units: applied, skipped };
}

export function rebuildSpec(base: ProjectSpec, events: readonly LoggedEvent[]): RebuildResult {
  return replay(base, events, () => true);
}

export function rebuildScaffoldSpec(
  base: { projectId: string; kitVersion: string },
  events: readonly LoggedEvent[],
): RebuildResult {
  return replay(createBaseSpec(base), events, (kind) => kind === "scaffold");
}

export interface RunBaseRef {
  projectId: string;
  versionId: string;
}

export function runBaseRef(input: StudioInput): RunBaseRef {
  if (input.mode === "create")
    return { projectId: input.projectId, versionId: input.scaffoldVersionId };
  if (input.mode === "branch")
    return { projectId: input.sourceProjectId, versionId: input.sourceVersionId };
  return { projectId: input.projectId, versionId: input.restoreVersionId ?? input.parentVersionId };
}

export function rebuildRunSpec(
  input: StudioInput,
  events: readonly LoggedEvent[],
  base: ProjectSpec,
): RebuildResult {
  const start = input.mode === "branch" ? rehomeSpec(base, input.projectId) : base;
  return replay(start, events, (kind) => kind !== "scaffold");
}
