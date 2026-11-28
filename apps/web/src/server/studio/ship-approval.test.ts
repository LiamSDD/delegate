import { approvals, withTenant } from "@delegate/db";
import { STUDIO_SHIP_COPY } from "@delegate/runtime";
import type { StudioShipRequestedPayload } from "@delegate/studio";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { type AppDatabase, createPgliteAppDatabase } from "../db";
import { createRunRecord, readAllEvents, type RunContext } from "../runs";
import { studioSession } from "./http";
import {
  createStudioShipApprovalWaiter,
  isStudioShipApprovalReady,
  pendingStudioShipApproval,
  recordStudioShipDecision,
  STUDIO_SHIP_APPROVAL_KIND,
  STUDIO_SHIP_APPROVAL_STEP,
  STUDIO_SHIP_TIMEOUT_ACTOR,
  StudioShipDecisionError,
} from "./ship-approval";
import { studioTestDeps, studioTestRequest } from "./testing";

let app: AppDatabase;

beforeAll(async () => {
  app = await createPgliteAppDatabase();
});

afterAll(async () => {
  await app.close();
});

const PROJECT = "11111111-1111-4111-8111-111111111111";
const VERSION = "22222222-2222-4222-8222-222222222222";

function request(overrides: Partial<StudioShipRequestedPayload> = {}): StudioShipRequestedPayload {
  return {
    approvalId: "ship_aaaaaaaaaaaabbbbbbbbbbbb",
    target: "share",
    projectId: PROJECT,
    versionId: VERSION,
    specHash: "a".repeat(64),
    outputHash: "b".repeat(64),
    kitVersion: "1.0.0",
    title: "Share Paws of Leeds version 1 as an unlisted link",
    reason:
      "Your approval confirms these are the pages you want public. It is not a safety review.",
    files: 4,
    bytes: 4_200,
    verdictArtifactId: "run_verdict",
    expiresAt: "2026-12-01T10:00:00.000Z",
    ...overrides,
  };
}

async function shipRun(): Promise<RunContext> {
  const studio = await studioSession(
    studioTestRequest("/api/studio/projects", { method: "POST" }),
    studioTestDeps(app),
    { write: true },
  );
  if (studio instanceof Response) throw new Error("expected a session");
  const { runId } = await createRunRecord(studio.app, studio.session, {
    missionId: "studio-ship",
    input: { target: "share", projectId: PROJECT, versionId: VERSION, expiresInDays: 7 },
    execution: "live",
  });
  return { runId, workspaceId: studio.session.workspaceId, userId: studio.session.userId };
}

async function rowsFor(ctx: RunContext) {
  return withTenant(app.db, ctx.userId, (tx) =>
    tx
      .select()
      .from(approvals)
      .where(and(eq(approvals.runId, ctx.runId), eq(approvals.stepId, STUDIO_SHIP_APPROVAL_STEP))),
  );
}

async function untilPending(ctx: RunContext) {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    const pending = await pendingStudioShipApproval(app, ctx.userId, ctx.runId);
    if (pending !== null) return pending;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error("no pending approval appeared");
}

describe("studio ship approval waiter", () => {
  it("is ready and names the approvals row Postgres looks for when it publishes", () => {
    expect(isStudioShipApprovalReady()).toBe(true);
    expect(STUDIO_SHIP_APPROVAL_KIND).toBe("studio-ship");
    expect(STUDIO_SHIP_APPROVAL_STEP).toBe("approve");
  });

  it("opens one approvals row bound to the hashes and returns the human decision recorded on it", async () => {
    const ctx = await shipRun();
    const waiter = createStudioShipApprovalWaiter({ app, ctx, pollMs: 5 });
    const waiting = waiter(request());
    const pending = await untilPending(ctx);
    expect(pending.action).toMatchObject({
      kind: "studio-ship",
      specHash: "a".repeat(64),
      outputHash: "b".repeat(64),
      approvalId: request().approvalId,
    });
    await recordStudioShipDecision(app, ctx, pending.rowId, {
      approvalId: pending.action.approvalId,
      decision: "approved",
      specHash: pending.action.specHash,
      actor: { type: "guest", id: ctx.userId },
    });
    await expect(waiting).resolves.toEqual({
      decision: "approved",
      decidedBy: { type: "guest", id: ctx.userId },
      specHash: "a".repeat(64),
    });
    const rows = await rowsFor(ctx);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.status).toBe("approved");
    const decided = (await readAllEvents(app, ctx.userId, ctx.runId)).filter(
      (event) => event.type === "studio.ship.decided",
    );
    expect(decided).toHaveLength(1);
    expect(decided[0]?.payload).toMatchObject({ decision: "approved", specHash: "a".repeat(64) });
  });

  it("finds its pending row again after a resume instead of opening a second one", async () => {
    const ctx = await shipRun();
    const first = createStudioShipApprovalWaiter({ app, ctx, pollMs: 5, timeoutMs: 60_000 });
    void first(request()).catch(() => undefined);
    const pending = await untilPending(ctx);
    const second = createStudioShipApprovalWaiter({ app, ctx, pollMs: 5 });
    const resumed = second(request());
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(await rowsFor(ctx)).toHaveLength(1);
    await recordStudioShipDecision(app, ctx, pending.rowId, {
      approvalId: pending.action.approvalId,
      decision: "rejected",
      specHash: pending.action.specHash,
      actor: { type: "guest", id: ctx.userId },
      reason: "Not yet",
    });
    await expect(resumed).resolves.toMatchObject({ decision: "rejected", reason: "Not yet" });
    expect(await rowsFor(ctx)).toHaveLength(1);
  });

  it("treats a timeout as a rejection by the system, recorded on the row and in the log", async () => {
    const ctx = await shipRun();
    const waiter = createStudioShipApprovalWaiter({ app, ctx, pollMs: 5, timeoutMs: 0 });
    await expect(waiter(request())).resolves.toEqual({
      decision: "rejected",
      decidedBy: STUDIO_SHIP_TIMEOUT_ACTOR,
      specHash: "a".repeat(64),
      reason: STUDIO_SHIP_COPY.timedOut,
    });
    const [row] = await rowsFor(ctx);
    expect(row?.status).toBe("rejected");
    const events = await readAllEvents(app, ctx.userId, ctx.runId);
    expect(events.at(-1)).toMatchObject({
      type: "studio.ship.decided",
      payload: { decision: "rejected", decidedBy: STUDIO_SHIP_TIMEOUT_ACTOR },
    });
  });

  it("refuses to decide the same approval twice", async () => {
    const ctx = await shipRun();
    const waiter = createStudioShipApprovalWaiter({ app, ctx, pollMs: 5 });
    const waiting = waiter(request());
    const pending = await untilPending(ctx);
    const decision = {
      approvalId: pending.action.approvalId,
      decision: "approved" as const,
      specHash: pending.action.specHash,
      actor: { type: "guest" as const, id: ctx.userId },
    };
    await recordStudioShipDecision(app, ctx, pending.rowId, decision);
    await expect(recordStudioShipDecision(app, ctx, pending.rowId, decision)).rejects.toEqual(
      new StudioShipDecisionError("already_resolved"),
    );
    await waiting;
  });
});
