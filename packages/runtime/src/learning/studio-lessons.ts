import {
  ArchetypeSchema,
  CheckIdSchema,
  STUDIO_ARTIFACT_KINDS,
  STUDIO_MISSION_ID,
  StudioChecksReportedPayloadSchema,
  StudioInputSchema,
  StudioVersionCommittedPayloadSchema,
  UnitResultSchema,
  studioPlaybookKey,
  type Archetype,
  type CheckId,
  type UnitResult,
} from "@delegate/studio";
import { z } from "zod";

import { type Lesson } from "./lessons";

export interface StudioLessonEvent {
  type: string;
  payload: unknown;
}

export const STUDIO_LESSON_LIMITS = { blockTypes: 6, checks: 4, added: 4 } as const;

const BLOCK_TYPE = /^[a-z][a-z0-9-]{0,31}$/;

function modelIdent(raw: string | undefined): string {
  if (raw === undefined) return "no-model";
  const value = raw
    .toLowerCase()
    .replace(/[^a-z0-9_.:/-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
  return value === "" ? "model" : value;
}

function plural(count: number, noun: string): string {
  return `${String(count)} ${noun}${count === 1 ? "" : "s"}`;
}

const ArtifactSchema = z.object({
  artifactId: z.string(),
  kind: z.string().optional(),
  content: z.looseObject({ archetype: ArchetypeSchema }).optional(),
});

export function studioArchetype(events: readonly StudioLessonEvent[]): Archetype | undefined {
  const versions = new Set<string>();
  let fromVersion: Archetype | undefined;
  let fromScaffold: Archetype | undefined;
  for (const event of events) {
    if (event.type === "artifact.created" || event.type === "artifact.updated") {
      const parsed = ArtifactSchema.safeParse(event.payload);
      if (!parsed.success) continue;
      if (event.type === "artifact.created" && parsed.data.kind === STUDIO_ARTIFACT_KINDS.version)
        versions.add(parsed.data.artifactId);
      if (versions.has(parsed.data.artifactId) && parsed.data.content !== undefined)
        fromVersion = parsed.data.content.archetype;
    }
    if (event.type === "studio.unit.settled") {
      const unit = UnitResultSchema.safeParse(event.payload);
      if (!unit.success || unit.data.kind !== "scaffold") continue;
      for (const op of unit.data.ops)
        if (op.op === "set_meta" && op.archetype !== undefined) fromScaffold = op.archetype;
    }
  }
  return fromVersion ?? fromScaffold;
}

export function studioRunPlaybookKey(events: readonly StudioLessonEvent[]): string {
  const archetype = studioArchetype(events);
  return archetype === undefined ? STUDIO_MISSION_ID : studioPlaybookKey(archetype);
}

function blockTypes(units: readonly UnitResult[]): Map<string, string> {
  const types = new Map<string, string>();
  for (const unit of units)
    for (const op of unit.ops)
      if (op.op === "add_block" && BLOCK_TYPE.test(op.block.type))
        types.set(`${op.pageId}/${op.block.id}`, op.block.type);
  return types;
}

function topFailure(units: readonly UnitResult[]): string | undefined {
  const counts = new Map<string, number>();
  for (const unit of units)
    for (const code of unit.failures) counts.set(code, (counts.get(code) ?? 0) + 1);
  return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0];
}

interface FillStats {
  type: string;
  model: string;
  units: UnitResult[];
}

function fillLessons(units: readonly UnitResult[], types: ReadonlyMap<string, string>): Lesson[] {
  const byType = new Map<string, UnitResult[]>();
  const byTypeModel = new Map<string, FillStats>();
  for (const unit of units) {
    if (unit.kind !== "fill" && unit.kind !== "fix") continue;
    const target = unit.target;
    const type =
      target?.blockId === undefined
        ? "block"
        : (types.get(`${target.pageId}/${target.blockId}`) ?? "block");
    byType.set(type, [...(byType.get(type) ?? []), unit]);
    const model = modelIdent(unit.servedBy?.model);
    const key = `${type}\u0000${model}`;
    const stats = byTypeModel.get(key) ?? { type, model, units: [] };
    stats.units.push(unit);
    byTypeModel.set(key, stats);
  }
  const lessons: Lesson[] = [];
  const ranked = [...byType.entries()].sort(
    (a, b) =>
      b[1].filter((unit) => unit.source === "default").length -
        a[1].filter((unit) => unit.source === "default").length || a[0].localeCompare(b[0]),
  );
  for (const [type, list] of ranked.slice(0, STUDIO_LESSON_LIMITS.blockTypes)) {
    const defaults = list.filter((unit) => unit.source === "default");
    if (defaults.length === 0) continue;
    const cause = topFailure(defaults);
    lessons.push({
      key: `fallback:studio_default:${type}`,
      kind: "fallback",
      polarity: "avoid",
      text: `${type} blocks kept the code default ${String(defaults.length)} of ${String(list.length)} times${cause === undefined ? "" : `, mostly ${cause.replace(/_/g, " ")}`}.`,
      stepId: "fill",
    });
  }
  const repaired = [...byTypeModel.values()]
    .map((stats) => ({
      ...stats,
      repairs: stats.units.filter((unit) => unit.source === "model" && unit.attempts > 1),
    }))
    .filter((stats) => stats.repairs.length > 0)
    .sort((a, b) => b.repairs.length - a.repairs.length || a.type.localeCompare(b.type))
    .slice(0, STUDIO_LESSON_LIMITS.blockTypes);
  for (const stats of repaired) {
    const cause = topFailure(stats.repairs);
    lessons.push({
      key: `fallback:studio_repair:${stats.type}:${stats.model}`,
      kind: "fallback",
      polarity: "avoid",
      text: `${stats.model} needed a repair turn on ${String(stats.repairs.length)} of ${plural(stats.units.length, `${stats.type} block`)}${cause === undefined ? "" : ` (${cause.replace(/_/g, " ")})`}.`,
      stepId: "fill",
    });
  }
  return lessons;
}

function checkLessons(events: readonly StudioLessonEvent[]): Lesson[] {
  const reports = events.flatMap((event) => {
    if (event.type !== "studio.checks.reported") return [];
    const parsed = StudioChecksReportedPayloadSchema.safeParse(event.payload);
    return parsed.success ? [parsed.data] : [];
  });
  const first = reports.find((report) => report.round === 0) ?? reports[0];
  const last = reports.at(-1);
  if (first === undefined || last === undefined) return [];
  const still = new Set<CheckId>(last.failing.map((item) => item.checkId));
  const firstIds = [
    ...new Set(
      first.failing.flatMap((item) => {
        const id = CheckIdSchema.safeParse(item.checkId);
        return id.success ? [id.data] : [];
      }),
    ),
  ];
  const lessons: Lesson[] = firstIds.slice(0, STUDIO_LESSON_LIMITS.checks).map((id) => ({
    key: `critic:studio_first_fail:${id}`,
    kind: "critic",
    polarity: "avoid",
    text: `${id} failed on the first check round and was ${still.has(id) ? "still failing at the end" : "fixed by the fix loop"}.`,
    stepId: "check",
  }));
  const rounds = Math.max(...reports.map((report) => report.round));
  if (rounds > 0)
    lessons.push({
      key: `critic:studio_fix_yield:${String(rounds)}`,
      kind: "critic",
      polarity: last.gate === "pass" ? "keep" : "avoid",
      text: `${plural(rounds, "fix round")} took failing checks from ${String(first.summary.failed)} to ${String(last.summary.failed)}; the gate ${last.gate === "pass" ? "passed" : "still failed"}.`,
      stepId: "fix",
    });
  return lessons;
}

function addedLessons(
  events: readonly StudioLessonEvent[],
  units: readonly UnitResult[],
): Lesson[] {
  const created = events.find((event) => event.type === "run.created");
  const input = StudioInputSchema.safeParse(
    (created?.payload as { input?: unknown } | undefined)?.input,
  );
  if (!input.success || input.data.mode !== "change" || input.data.restoreVersionId !== undefined)
    return [];
  const committed = events.flatMap((event) => {
    if (event.type !== "studio.version.committed") return [];
    const parsed = StudioVersionCommittedPayloadSchema.safeParse(event.payload);
    return parsed.success ? [parsed.data] : [];
  });
  if (committed.at(-1)?.number !== 2) return [];
  const added = [
    ...new Set(
      units
        .filter((unit) => unit.kind === "edit" || unit.kind === "user")
        .flatMap((unit) => unit.ops)
        .flatMap((op) =>
          op.op === "add_block" && BLOCK_TYPE.test(op.block.type) ? [op.block.type] : [],
        ),
    ),
  ];
  return added.slice(0, STUDIO_LESSON_LIMITS.added).map((type) => ({
    key: `plan_shape:studio_added:${type}`,
    kind: "plan_shape",
    polarity: "keep",
    text: `The first change after version 1 added a ${type} block, so version 1 was missing it.`,
    stepId: "compose",
  }));
}

export function extractStudioLessons(events: readonly StudioLessonEvent[]): Lesson[] {
  const units: UnitResult[] = [];
  const seen = new Set<string>();
  for (const event of events) {
    if (event.type !== "studio.unit.settled") continue;
    const parsed = UnitResultSchema.safeParse(event.payload);
    if (!parsed.success || seen.has(parsed.data.unitId)) continue;
    seen.add(parsed.data.unitId);
    units.push(parsed.data);
  }
  return [
    ...checkLessons(events),
    ...fillLessons(units, blockTypes(units)),
    ...addedLessons(events, units),
  ];
}
