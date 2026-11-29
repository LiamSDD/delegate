import { endedWithYield, type RunEvent } from "@delegate/runtime";
import {
  applyOps,
  STUDIO_STEP_IDS,
  touchedBlocks,
  type FillSource,
  type ProjectSpec,
  type StudioChecksReportedPayload,
  type StudioStepId,
  type StudioVersionCommittedPayload,
  type UnitResult,
} from "@delegate/studio";

export type LivePhase = "waiting" | StudioStepId | "yielded" | "completed" | "failed";

export const PHASE_LABELS: Record<LivePhase, string> = {
  waiting: "Starting the build",
  brief: "Reading your request",
  compose: "Choosing blocks",
  fill: "Writing blocks",
  check: "Checking the exact files",
  fix: "Fixing what the checks found",
  finalise: "Committing the version",
  yielded: "Paused between invocations",
  completed: "Finished",
  failed: "Stopped with an error",
};

export const STEP_ORDER: readonly StudioStepId[] = [
  STUDIO_STEP_IDS.brief,
  STUDIO_STEP_IDS.compose,
  STUDIO_STEP_IDS.fill,
  STUDIO_STEP_IDS.check,
  STUDIO_STEP_IDS.fix,
  STUDIO_STEP_IDS.finalise,
];

export interface LiveBlock {
  pageId: string;
  blockId: string;
  type: string | null;
  source: FillSource | null;
}

export interface LiveUnit {
  unitId: string;
  kind: UnitResult["kind"];
  source: FillSource;
  target: string | null;
  label: string;
  failures: number;
  servedBy: string | null;
}

const UNIT_LABELS: Record<UnitResult["kind"], string> = {
  scaffold: "The starting pages",
  brief: "The brief",
  compose: "Pages and blocks",
  edit: "The plan for this change",
  fill: "A block",
  fix: "A fix",
  user: "Your edits",
};

function humanType(type: string): string {
  const spaced = type.replace(/-/g, " ");
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

export function unitLabel(unit: UnitResult, spec: ProjectSpec | null): string {
  const target = unit.target;
  if (target === undefined) return UNIT_LABELS[unit.kind];
  const page = spec?.pages.find((candidate) => candidate.id === target.pageId);
  const pageTitle = page?.title ?? target.pageId;
  if (target.blockId === undefined) return `${UNIT_LABELS[unit.kind]} on ${pageTitle}`;
  const block = page?.blocks.find((candidate) => candidate.id === target.blockId);
  const heading = typeof block?.slots.heading === "string" ? block.slots.heading.trim() : "";
  const name = heading !== "" ? heading : humanType(block?.type ?? target.blockId);
  return `${unit.kind === "fix" ? "Fixed " : ""}${name} on ${pageTitle}`;
}

export interface LiveBuild {
  phase: LivePhase;
  steps: { id: StudioStepId; status: "pending" | "running" | "done" }[];
  units: { settled: number; model: number; code: number; user: number; failures: number };
  blocks: { total: number; settled: number; model: number; code: number; user: number } | null;
  pending: LiveBlock[];
  recent: LiveUnit[];
  checks: Pick<StudioChecksReportedPayload, "summary" | "gate" | "round"> | null;
  version: Pick<StudioVersionCommittedPayload, "versionId" | "number" | "status" | "mode"> | null;
  error: string | null;
  summary: string | null;
  fallbacks: number;
}

function key(pageId: string, blockId: string): string {
  return `${pageId}/${blockId}`;
}

const FILL_KINDS: ReadonlySet<UnitResult["kind"]> = new Set(["fill", "fix", "user"]);
const SHAPE_KINDS: ReadonlySet<UnitResult["kind"]> = new Set(["compose", "edit"]);

export function liveBuild(events: readonly RunEvent[], base: ProjectSpec | null): LiveBuild {
  const units: UnitResult[] = [];
  const seen = new Set<string>();
  const started = new Set<string>();
  const completed = new Set<string>();
  let current: StudioStepId | null = null;
  let checks: LiveBuild["checks"] = null;
  let version: LiveBuild["version"] = null;
  let error: string | null = null;
  let finished = false;
  let summary: string | null = null;
  let fallbacks = 0;

  for (const event of events) {
    switch (event.type) {
      case "studio.unit.settled":
        if (!seen.has(event.payload.unitId)) {
          seen.add(event.payload.unitId);
          units.push(event.payload);
        }
        break;
      case "step.started":
        started.add(event.stepId);
        if ((STEP_ORDER as readonly string[]).includes(event.stepId))
          current = event.stepId as StudioStepId;
        break;
      case "step.completed":
        completed.add(event.stepId);
        break;
      case "studio.checks.reported":
        checks = {
          summary: event.payload.summary,
          gate: event.payload.gate,
          round: event.payload.round,
        };
        break;
      case "studio.version.committed":
        if (event.payload.status !== "scaffold")
          version = {
            versionId: event.payload.versionId,
            number: event.payload.number,
            status: event.payload.status,
            mode: event.payload.mode,
          };
        break;
      case "model.fallback":
        fallbacks += 1;
        break;
      case "run.failed":
        error = event.payload.error.message;
        break;
      case "run.completed":
        finished = true;
        summary = event.payload.summary;
        break;
      default:
        break;
    }
  }

  const work = units.filter((unit) => unit.kind !== "scaffold");
  let spec = base;
  if (spec !== null)
    for (const unit of work) {
      const result = applyOps(spec, unit.ops, { skipInvalid: true });
      if (result.ok) spec = result.spec;
    }

  const shaped = new Map<string, LiveBlock>();
  for (const unit of work.filter((candidate) => SHAPE_KINDS.has(candidate.kind)))
    for (const ref of touchedBlocks(unit.ops)) {
      const block =
        spec === null
          ? undefined
          : spec.pages
              .find((page) => page.id === ref.pageId)
              ?.blocks.find((b) => b.id === ref.blockId);
      if (spec !== null && block === undefined) {
        shaped.delete(key(ref.pageId, ref.blockId));
        continue;
      }
      shaped.set(key(ref.pageId, ref.blockId), {
        pageId: ref.pageId,
        blockId: ref.blockId,
        type: block?.type ?? null,
        source: null,
      });
    }

  for (const unit of work.filter((candidate) => FILL_KINDS.has(candidate.kind))) {
    const target = unit.target;
    if (target?.blockId === undefined) continue;
    const entry = shaped.get(key(target.pageId, target.blockId));
    if (entry !== undefined) entry.source = unit.source;
  }

  const shapedBlocks = [...shaped.values()];
  const blocks =
    shapedBlocks.length === 0
      ? null
      : {
          total: shapedBlocks.length,
          settled: shapedBlocks.filter((block) => block.source !== null).length,
          model: shapedBlocks.filter((block) => block.source === "model").length,
          code: shapedBlocks.filter((block) => block.source === "default").length,
          user: shapedBlocks.filter((block) => block.source === "user").length,
        };

  const yielded = !finished && error === null && endedWithYield(events);
  const phase: LivePhase =
    error !== null
      ? "failed"
      : finished
        ? "completed"
        : yielded
          ? "yielded"
          : (current ?? "waiting");

  return {
    phase,
    steps: STEP_ORDER.map((id) => ({
      id,
      status: completed.has(id) ? "done" : started.has(id) ? "running" : "pending",
    })),
    units: {
      settled: work.length,
      model: work.filter((unit) => unit.source === "model").length,
      code: work.filter((unit) => unit.source === "default").length,
      user: work.filter((unit) => unit.source === "user").length,
      failures: work.reduce((sum, unit) => sum + unit.failures.length, 0),
    },
    blocks,
    pending: shapedBlocks.filter((block) => block.source === null),
    recent: work
      .slice(-6)
      .reverse()
      .map((unit) => ({
        unitId: unit.unitId,
        kind: unit.kind,
        source: unit.source,
        target:
          unit.target === undefined
            ? null
            : unit.target.blockId === undefined
              ? unit.target.pageId
              : `${unit.target.pageId}/${unit.target.blockId}`,
        label: unitLabel(unit, spec),
        failures: unit.failures.length,
        servedBy:
          unit.servedBy === undefined ? null : `${unit.servedBy.provider} · ${unit.servedBy.model}`,
      })),
    checks,
    version,
    error,
    summary,
    fallbacks,
  };
}
