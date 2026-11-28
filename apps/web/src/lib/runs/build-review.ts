import {
  BUILD_BATCH_COPY,
  BUILD_BATCH_MAX_ITEMS,
  type BuildBatchItemView,
} from "@delegate/runtime";
import { buildSourceKey } from "@delegate/studio";
import { z } from "zod";

export const BUILD_ROW_STATES = [
  "queued",
  "building",
  "verified",
  "partial",
  "failed",
  "expired",
] as const;

export const BuildRowStatusSchema = z.strictObject({
  key: z.string().min(1).max(64),
  state: z.enum(BUILD_ROW_STATES),
  position: z.number().int().min(1).max(BUILD_BATCH_MAX_ITEMS).optional(),
  runId: z.uuid().optional(),
  projectId: z.uuid().optional(),
});
export type BuildRowStatus = z.infer<typeof BuildRowStatusSchema>;

export const BuildStatusResponseSchema = z.strictObject({
  builds: z.array(BuildRowStatusSchema).max(64),
  batchRunId: z.uuid().nullable(),
});
export type BuildStatusResponse = z.infer<typeof BuildStatusResponseSchema>;

export const BuildStartedSchema = z.object({
  runId: z.uuid(),
  projectId: z.uuid(),
  reused: z.boolean(),
});
export const BuildQueuedSchema = z.object({
  queued: z.literal(true),
  position: z.number().int().min(1),
  batchRunId: z.uuid(),
});
export const BuildAllStartedSchema = z.object({
  batchRunId: z.uuid(),
  items: z.number().int().min(1),
});
export const BuildErrorSchema = z.object({ error: z.object({ message: z.string() }) });

export const BUILD_REVIEW_COPY = {
  heading: "Build these suggestions",
  intro:
    "Build writes each suggestion as a real project and checks it in a sandbox. Build all queues one build per suggestion; they start as build slots free up.",
  build: "Build",
  buildAll: (count: number) => `Build all (${String(count)})`,
  approve: "Approve",
  approveAll: "Approve all",
  approved: "Approved",
  starting: "Starting…",
  building: BUILD_BATCH_COPY.building,
  waiting: BUILD_BATCH_COPY.waiting,
  open: BUILD_BATCH_COPY.open,
  verified: "Built and checked",
  partial: "Built with errors still open",
  failed: "This build did not finish.",
  expired: BUILD_BATCH_COPY.expired,
  busy: BUILD_BATCH_COPY.busy,
  unreachable: "Could not reach the server. Try again.",
} as const;

export type RowBuild =
  | { state: "idle" }
  | { state: "starting" }
  | { state: "queued"; position: number }
  | { state: "building"; runId: string }
  | { state: "verified" | "partial"; runId: string }
  | { state: "failed"; runId?: string }
  | { state: "expired" };

const IDLE: RowBuild = { state: "idle" };

export function opportunityKey(runId: string, opportunityId: string): string {
  return buildSourceKey({ kind: "opportunity", runId, opportunityId });
}

export function planStepKey(runId: string, stepId: string): string {
  return buildSourceKey({ kind: "plan-step", runId, stepId });
}

export function rowBuildFromStatus(row: BuildRowStatus): RowBuild {
  switch (row.state) {
    case "queued":
      return { state: "queued", position: row.position ?? 1 };
    case "building":
    case "verified":
    case "partial":
      return row.runId === undefined ? { state: "failed" } : { state: row.state, runId: row.runId };
    case "failed":
      return row.runId === undefined ? { state: "failed" } : { state: "failed", runId: row.runId };
    case "expired":
      return { state: "expired" };
  }
}

export function rowBuildFromBatchItem(item: BuildBatchItemView): RowBuild {
  if (item.status === "queued") return { state: "queued", position: item.position };
  if (item.status === "expired") return { state: "expired" };
  if (item.childRunId === undefined) return { state: "failed" };
  if (item.status === "started") return { state: "building", runId: item.childRunId };
  return { state: item.status, runId: item.childRunId };
}

export function canBuild(build: RowBuild): boolean {
  return (
    build.state === "idle" ||
    build.state === "expired" ||
    (build.state === "failed" && build.runId === undefined)
  );
}

export function isOpen(build: RowBuild): boolean {
  return build.state === "starting" || build.state === "queued" || build.state === "building";
}

export interface RowView {
  label: string;
  note: string | null;
  href: string | null;
  tone: "neutral" | "accent" | "success" | "warning" | "danger";
}

export function rowView(build: RowBuild): RowView {
  switch (build.state) {
    case "idle":
      return { label: BUILD_REVIEW_COPY.build, note: null, href: null, tone: "neutral" };
    case "starting":
      return { label: BUILD_REVIEW_COPY.starting, note: null, href: null, tone: "accent" };
    case "queued":
      return {
        label: BUILD_REVIEW_COPY.waiting(build.position),
        note: null,
        href: null,
        tone: "neutral",
      };
    case "building":
      return {
        label: BUILD_REVIEW_COPY.building,
        note: null,
        href: `/runs/${build.runId}`,
        tone: "accent",
      };
    case "verified":
      return {
        label: BUILD_REVIEW_COPY.open,
        note: BUILD_REVIEW_COPY.verified,
        href: `/runs/${build.runId}`,
        tone: "success",
      };
    case "partial":
      return {
        label: BUILD_REVIEW_COPY.open,
        note: BUILD_REVIEW_COPY.partial,
        href: `/runs/${build.runId}`,
        tone: "warning",
      };
    case "failed":
      return build.runId === undefined
        ? {
            label: BUILD_REVIEW_COPY.build,
            note: BUILD_REVIEW_COPY.failed,
            href: null,
            tone: "danger",
          }
        : {
            label: BUILD_REVIEW_COPY.open,
            note: BUILD_REVIEW_COPY.failed,
            href: `/runs/${build.runId}`,
            tone: "danger",
          };
    case "expired":
      return {
        label: BUILD_REVIEW_COPY.build,
        note: BUILD_REVIEW_COPY.expired,
        href: null,
        tone: "warning",
      };
  }
}

export interface ReviewState {
  approved: Readonly<Record<string, true>>;
  builds: Readonly<Record<string, RowBuild>>;
  batchRunId: string | null;
  error: string | null;
}

export type ReviewAction =
  | { type: "approve"; key: string }
  | { type: "approve-all"; keys: readonly string[] }
  | { type: "starting"; keys: readonly string[] }
  | { type: "started"; key: string; runId: string }
  | { type: "queued"; key: string; position: number; batchRunId: string }
  | { type: "batch"; keys: readonly string[]; batchRunId: string }
  | { type: "refused"; keys: readonly string[]; message: string }
  | { type: "status"; status: BuildStatusResponse };

export function initialReview(buildsByKey: Readonly<Record<string, RowBuild>> = {}): ReviewState {
  return { approved: {}, builds: { ...buildsByKey }, batchRunId: null, error: null };
}

export function buildOf(state: ReviewState, key: string): RowBuild {
  return state.builds[key] ?? IDLE;
}

function withBuilds(
  state: ReviewState,
  keys: readonly string[],
  build: (key: string, index: number) => RowBuild,
): Readonly<Record<string, RowBuild>> {
  const builds = { ...state.builds };
  keys.forEach((key, index) => {
    builds[key] = build(key, index);
  });
  return builds;
}

export function reviewReducer(state: ReviewState, action: ReviewAction): ReviewState {
  switch (action.type) {
    case "approve":
      return { ...state, approved: { ...state.approved, [action.key]: true } };
    case "approve-all":
      return {
        ...state,
        approved: {
          ...state.approved,
          ...Object.fromEntries(action.keys.map((key) => [key, true])),
        },
      };
    case "starting":
      return {
        ...state,
        error: null,
        builds: withBuilds(state, action.keys, () => ({ state: "starting" })),
      };
    case "started":
      return {
        ...state,
        builds: { ...state.builds, [action.key]: { state: "building", runId: action.runId } },
      };
    case "queued":
      return {
        ...state,
        batchRunId: action.batchRunId,
        builds: { ...state.builds, [action.key]: { state: "queued", position: action.position } },
      };
    case "batch":
      return {
        ...state,
        batchRunId: action.batchRunId,
        builds: withBuilds(state, action.keys, (_key, index) => ({
          state: "queued",
          position: index + 1,
        })),
      };
    case "refused":
      return {
        ...state,
        error: action.message,
        builds: withBuilds(state, action.keys, () => IDLE),
      };
    case "status": {
      const builds = { ...state.builds };
      for (const row of action.status.builds) {
        if (builds[row.key]?.state === "starting") continue;
        builds[row.key] = rowBuildFromStatus(row);
      }
      return { ...state, builds, batchRunId: action.status.batchRunId ?? state.batchRunId };
    }
  }
}

export function buildableKeys(state: ReviewState, keys: readonly string[]): string[] {
  return keys.filter((key) => canBuild(buildOf(state, key))).slice(0, BUILD_BATCH_MAX_ITEMS);
}

export function hasOpenBuilds(state: ReviewState): boolean {
  return Object.values(state.builds).some(isOpen);
}
