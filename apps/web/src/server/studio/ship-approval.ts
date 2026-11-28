import {
  approvals,
  auditLog,
  recordAudit,
  resolveApproval,
  runEvents,
  type TenantTx,
  withTenant,
} from "@delegate/db";
import { STUDIO_SHIP_COPY } from "@delegate/runtime";
import type { AwaitStudioShipApproval } from "@delegate/runtime/server";
import {
  Sha256Schema,
  StudioShipRequestedPayloadSchema,
  type StudioShipDecidedPayload,
  type StudioShipRequestedPayload,
} from "@delegate/studio";
import { and, desc, eq, sql } from "drizzle-orm";
import { z } from "zod";

import type { AppDatabase } from "../db";
import {
  appendEvent,
  getRunRecord,
  isTerminalEventType,
  RunAlreadyTerminalError,
  type RunContext,
} from "../runs";
import { abortableSleep } from "../sse";
import { notifyApprovalRequested } from "../webhooks/outbox";

export const STUDIO_SHIP_APPROVAL_STEP = "approve";
export const STUDIO_SHIP_APPROVAL_KIND = "studio-ship";
export const STUDIO_SHIP_POLL_MS = 1_000;
export const STUDIO_SHIP_APPROVAL_TIMEOUT_MS = 10 * 60_000;
export const STUDIO_SHIP_DECISION_ACTION = "studio.ship.decision";
export const STUDIO_SHIP_DECISION_LOG_WAIT_POLLS = 10;
export const STUDIO_SHIP_TIMEOUT_ACTOR = {
  type: "system",
  id: "studio-ship-approval-timeout",
} as const;

export const StudioShipActionSchema = StudioShipRequestedPayloadSchema.extend({
  kind: z.literal(STUDIO_SHIP_APPROVAL_KIND),
});
export type StudioShipAction = z.infer<typeof StudioShipActionSchema>;

const ActorSchema = z.strictObject({
  type: z.enum(["member", "guest", "agent", "system"]),
  id: z.string().min(1).max(200),
});

const DecisionDetailsSchema = z.strictObject({
  approvalId: z.string().min(1),
  decision: z.enum(["approved", "rejected"]),
  specHash: Sha256Schema,
  actor: ActorSchema,
  reason: z.string().max(500).optional(),
});
export type StudioShipDecisionDetails = z.infer<typeof DecisionDetailsSchema>;

export type StudioShipWaiterDecision = Pick<
  StudioShipDecidedPayload,
  "decision" | "decidedBy" | "specHash" | "reason"
>;

export class StudioShipDecisionError extends Error {
  override readonly name = "StudioShipDecisionError";
  constructor(readonly code: "forbidden" | "already_resolved") {
    super(code);
  }
}

export interface StudioShipApprovalRow {
  rowId: string;
  status: "pending" | "approved" | "rejected" | "expired";
  requestedAt: Date;
  action: StudioShipAction;
}

export function isStudioShipApprovalReady(): boolean {
  return true;
}

function postgresCode(error: unknown): string | null {
  let current: unknown = error;
  for (let depth = 0; depth < 4 && current instanceof Error; depth += 1) {
    const code = (current as Error & { code?: unknown }).code;
    if (typeof code === "string" && /^[0-9A-Z]{5}$/.test(code)) return code;
    current = current.cause;
  }
  return null;
}

async function rowsOf(tx: TenantTx, runId: string): Promise<StudioShipApprovalRow[]> {
  const rows = await tx
    .select({
      id: approvals.id,
      status: approvals.status,
      requestedAt: approvals.requestedAt,
      action: approvals.action,
    })
    .from(approvals)
    .where(and(eq(approvals.runId, runId), eq(approvals.stepId, STUDIO_SHIP_APPROVAL_STEP)))
    .orderBy(desc(approvals.requestedAt));
  return rows.flatMap((row) => {
    const action = StudioShipActionSchema.safeParse(row.action);
    return action.success
      ? [{ rowId: row.id, status: row.status, requestedAt: row.requestedAt, action: action.data }]
      : [];
  });
}

export async function studioShipApprovalOf(
  app: AppDatabase,
  userId: string,
  runId: string,
): Promise<StudioShipApprovalRow | null> {
  if (!z.uuid().safeParse(runId).success) return null;
  const rows = await withTenant(app.db, userId, (tx) => rowsOf(tx, runId));
  return rows[0] ?? null;
}

export async function pendingStudioShipApproval(
  app: AppDatabase,
  userId: string,
  runId: string,
): Promise<StudioShipApprovalRow | null> {
  const row = await studioShipApprovalOf(app, userId, runId);
  return row?.status === "pending" ? row : null;
}

async function latestDecision(
  tx: TenantTx,
  rowId: string,
): Promise<StudioShipDecisionDetails | null> {
  const [entry] = await tx
    .select({ details: auditLog.details })
    .from(auditLog)
    .where(and(eq(auditLog.approvalId, rowId), eq(auditLog.action, STUDIO_SHIP_DECISION_ACTION)))
    .orderBy(desc(auditLog.id))
    .limit(1);
  if (entry === undefined) return null;
  const parsed = DecisionDetailsSchema.safeParse(entry.details);
  return parsed.success ? parsed.data : null;
}

export async function recordStudioShipDecision(
  app: AppDatabase,
  ctx: RunContext,
  rowId: string,
  details: StudioShipDecisionDetails,
): Promise<void> {
  const parsed = DecisionDetailsSchema.parse(details);
  try {
    await withTenant(app.db, ctx.userId, async (tx) => {
      await resolveApproval(tx, rowId, parsed.decision);
      await recordAudit(tx, {
        workspaceId: ctx.workspaceId,
        action: STUDIO_SHIP_DECISION_ACTION,
        target: `run:${ctx.runId}`,
        decision: "n/a",
        approvalId: rowId,
        details: { ...parsed },
      });
    });
  } catch (error: unknown) {
    const code = postgresCode(error);
    if (code === "42501") throw new StudioShipDecisionError("forbidden");
    if (code === "55000") throw new StudioShipDecisionError("already_resolved");
    throw error;
  }
  try {
    await appendEvent(app, ctx, {
      type: "studio.ship.decided",
      stepId: STUDIO_SHIP_APPROVAL_STEP,
      payload: {
        approvalId: parsed.approvalId,
        decision: parsed.decision,
        decidedBy: parsed.actor,
        specHash: parsed.specHash,
        ...(parsed.reason === undefined ? {} : { reason: parsed.reason }),
      },
    });
  } catch (error: unknown) {
    if (!(error instanceof RunAlreadyTerminalError)) throw error;
  }
}

async function findOrOpen(
  app: AppDatabase,
  ctx: RunContext,
  request: StudioShipRequestedPayload,
): Promise<StudioShipApprovalRow> {
  return withTenant(app.db, ctx.userId, async (tx) => {
    const existing = (await rowsOf(tx, ctx.runId)).find(
      (row) => row.action.approvalId === request.approvalId,
    );
    if (existing !== undefined) return existing;
    const action = StudioShipActionSchema.parse({ ...request, kind: STUDIO_SHIP_APPROVAL_KIND });
    const [created] = await tx
      .insert(approvals)
      .values({
        runId: ctx.runId,
        workspaceId: ctx.workspaceId,
        stepId: STUDIO_SHIP_APPROVAL_STEP,
        action,
      })
      .returning({
        id: approvals.id,
        status: approvals.status,
        requestedAt: approvals.requestedAt,
      });
    if (created === undefined) throw new Error("approval insert returned no row");
    return {
      rowId: created.id,
      status: created.status,
      requestedAt: created.requestedAt,
      action,
    };
  });
}

async function decisionFor(
  app: AppDatabase,
  userId: string,
  rowId: string,
): Promise<StudioShipDecisionDetails | "pending"> {
  return withTenant(app.db, userId, async (tx) => {
    const [row] = await tx
      .select({ status: approvals.status, action: approvals.action })
      .from(approvals)
      .where(eq(approvals.id, rowId));
    if (row === undefined || row.status === "pending") return "pending";
    const recorded = await latestDecision(tx, rowId);
    if (recorded !== null) return recorded;
    const action = StudioShipActionSchema.parse(row.action);
    return {
      approvalId: action.approvalId,
      decision: "rejected",
      specHash: action.specHash,
      actor: STUDIO_SHIP_TIMEOUT_ACTOR,
      reason: "The approval was resolved without a recorded decision, so nothing was shipped.",
    };
  });
}

async function decisionLogged(
  app: AppDatabase,
  userId: string,
  runId: string,
  approvalId: string,
): Promise<boolean> {
  return withTenant(app.db, userId, async (tx) => {
    const [row] = await tx
      .select({ id: runEvents.id })
      .from(runEvents)
      .where(
        and(
          eq(runEvents.runId, runId),
          eq(runEvents.type, "studio.ship.decided"),
          sql`${runEvents.payload}->>'approvalId' = ${approvalId}`,
        ),
      )
      .limit(1);
    return row !== undefined;
  });
}

function toDecision(recorded: StudioShipDecisionDetails): StudioShipWaiterDecision {
  return {
    decision: recorded.decision,
    decidedBy: recorded.actor,
    specHash: recorded.specHash,
    ...(recorded.reason === undefined ? {} : { reason: recorded.reason }),
  };
}

export interface StudioShipApprovalWaiterOptions {
  app: AppDatabase;
  ctx: RunContext;
  pollMs?: number;
  timeoutMs?: number;
  now?: () => number;
  signal?: AbortSignal;
}

export class StudioShipWaitAbandonedError extends Error {
  override readonly name = "StudioShipWaitAbandonedError";
}

export function createStudioShipApprovalWaiter(
  options: StudioShipApprovalWaiterOptions,
): AwaitStudioShipApproval {
  const { app, ctx } = options;
  const pollMs = options.pollMs ?? STUDIO_SHIP_POLL_MS;
  const timeoutMs = options.timeoutMs ?? STUDIO_SHIP_APPROVAL_TIMEOUT_MS;
  const now = options.now ?? Date.now;
  const signal = options.signal ?? new AbortController().signal;
  return async (request) => {
    const row = await findOrOpen(app, ctx, request);
    if (row.status === "pending")
      await notifyApprovalRequested(app, ctx, {
        id: row.rowId,
        kind: "ship",
        summary: request.title,
      });
    const deadline = row.requestedAt.getTime() + timeoutMs;
    for (;;) {
      const recorded = await decisionFor(app, ctx.userId, row.rowId);
      if (recorded !== "pending") {
        for (let poll = 0; poll < STUDIO_SHIP_DECISION_LOG_WAIT_POLLS; poll += 1) {
          if (await decisionLogged(app, ctx.userId, ctx.runId, request.approvalId)) break;
          await abortableSleep(pollMs, signal);
        }
        return toDecision(recorded);
      }
      const run = await getRunRecord(app, ctx.userId, ctx.runId);
      if (run === null || (run.lastEventType !== null && isTerminalEventType(run.lastEventType)))
        throw new StudioShipWaitAbandonedError("The run ended while waiting for approval");
      if (now() >= deadline) {
        const timedOut: StudioShipDecisionDetails = {
          approvalId: request.approvalId,
          decision: "rejected",
          specHash: request.specHash,
          actor: STUDIO_SHIP_TIMEOUT_ACTOR,
          reason: STUDIO_SHIP_COPY.timedOut,
        };
        try {
          await recordStudioShipDecision(app, ctx, row.rowId, timedOut);
          return toDecision(timedOut);
        } catch (error: unknown) {
          if (!(error instanceof StudioShipDecisionError && error.code === "already_resolved"))
            throw error;
        }
        continue;
      }
      await abortableSleep(pollMs, signal);
    }
  };
}
