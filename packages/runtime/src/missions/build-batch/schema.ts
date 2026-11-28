import { BuildSourceSchema, type CodeTemplateId } from "@delegate/studio";
import { z } from "zod";

import {
  BUILD_BATCH_MAX_ITEMS,
  BuildItemKeySchema,
  BuildItemOutcomeSchema,
  EventOrderError,
  type RunEventDraft,
  type RunEventOf,
  type RunEventType,
} from "../../events";

export const BUILD_BATCH_MISSION_ID = "build-batch" as const;
export const BUILD_BATCH_REPORT_KIND = "build-batch-report" as const;
export const BUILD_QUEUE_TTL_MS = 24 * 3_600_000;
export const BUILD_BATCH_POLICY_ID = "build-batch" as const;
export const BUILD_WAIT_TOOL = "build.wait" as const;

export const BuildBatchItemSchema = z.strictObject({
  key: BuildItemKeySchema,
  source: BuildSourceSchema,
});
export type BuildBatchItem = z.infer<typeof BuildBatchItemSchema>;

export const BuildBatchInputSchema = z
  .strictObject({
    sourceRunId: z.uuid(),
    items: z.array(BuildBatchItemSchema).min(1).max(BUILD_BATCH_MAX_ITEMS),
  })
  .superRefine((input, ctx) => {
    const keys = new Set<string>();
    for (const [index, item] of input.items.entries()) {
      if (keys.has(item.key))
        ctx.addIssue({ code: "custom", path: ["items", index, "key"], message: "Duplicate key" });
      keys.add(item.key);
      if (item.source.runId !== input.sourceRunId)
        ctx.addIssue({
          code: "custom",
          path: ["items", index, "source", "runId"],
          message: "Every item comes from the source run",
        });
    }
  });
export type BuildBatchInput = z.infer<typeof BuildBatchInputSchema>;

export const BUILD_ITEM_STATES = ["queued", "started", ...BuildItemOutcomeSchema.options] as const;
export const BuildItemStateSchema = z.enum(BUILD_ITEM_STATES);
export type BuildItemState = z.infer<typeof BuildItemStateSchema>;

export const BuildBatchReportSchema = z.strictObject({
  sourceRunId: z.uuid(),
  items: z
    .array(
      z.strictObject({
        key: BuildItemKeySchema,
        position: z.number().int().min(1).max(BUILD_BATCH_MAX_ITEMS),
        status: BuildItemOutcomeSchema,
        childRunId: z.uuid().nullable(),
      }),
    )
    .min(1)
    .max(BUILD_BATCH_MAX_ITEMS),
  counts: z.strictObject({
    verified: z.number().int().nonnegative(),
    partial: z.number().int().nonnegative(),
    failed: z.number().int().nonnegative(),
    expired: z.number().int().nonnegative(),
  }),
});
export type BuildBatchReport = z.infer<typeof BuildBatchReportSchema>;

export interface BuildBatchItemView {
  key: string;
  position: number;
  status: BuildItemState;
  childRunId?: string;
  projectId?: string;
  templateId?: CodeTemplateId;
  queuedAt?: string;
}

type FoldableEvent = {
  [T in RunEventType]: Pick<RunEventOf<T>, "type" | "payload"> & { at?: string };
}[RunEventType];

export function foldBuildBatch(events: readonly FoldableEvent[]): {
  items: BuildBatchItemView[];
} {
  const items = new Map<string, BuildBatchItemView>();
  for (const event of events) {
    if (event.type === "build.item.queued") {
      const { key, position } = event.payload;
      if (items.has(key)) throw new EventOrderError(`build.item.queued repeats ${key}`);
      items.set(key, {
        key,
        position,
        status: "queued",
        ...(event.at === undefined ? {} : { queuedAt: event.at }),
      });
    }
    if (event.type === "build.item.started") {
      const payload = event.payload;
      const item = items.get(payload.key);
      if (item?.status !== "queued")
        throw new EventOrderError(`build.item.started for ${payload.key} that is not queued`);
      item.status = "started";
      item.childRunId = payload.childRunId;
      item.projectId = payload.projectId;
      item.templateId = payload.templateId;
    }
    if (event.type === "build.item.settled") {
      const payload = event.payload;
      const item = items.get(payload.key);
      if (item === undefined || (item.status !== "queued" && item.status !== "started"))
        throw new EventOrderError(`build.item.settled for ${payload.key} that is not open`);
      if (item.status === "started" && payload.childRunId !== item.childRunId)
        throw new EventOrderError(`build.item.settled for ${payload.key} names another child`);
      item.status = payload.status;
    }
  }
  return { items: [...items.values()].sort((a, b) => a.position - b.position) };
}

export function isOpenBuildItem(item: Pick<BuildBatchItemView, "status">): boolean {
  return item.status === "queued" || item.status === "started";
}

type MarkerEvent = FoldableEvent;

export function buildWaitMarkerDraft(
  runId: string,
  progress: { settled: number; remaining: number },
): RunEventDraft {
  return {
    runId,
    type: "policy.decided",
    payload: {
      tool: BUILD_WAIT_TOOL,
      decision: "allow",
      policyId: BUILD_BATCH_POLICY_ID,
      reason: `Waiting for build slots and running builds: ${String(progress.settled)} settled, ${String(progress.remaining)} still open. The batch continues when a build finishes or the page is opened again.`,
    },
  };
}

export function isBuildWaitMarker(event: MarkerEvent): boolean {
  return (
    event.type === "policy.decided" &&
    event.payload.policyId === BUILD_BATCH_POLICY_ID &&
    event.payload.tool === BUILD_WAIT_TOOL
  );
}

export function endedWithBuildWait(events: readonly MarkerEvent[]): boolean {
  const last = events.at(-1);
  return last !== undefined && isBuildWaitMarker(last);
}
