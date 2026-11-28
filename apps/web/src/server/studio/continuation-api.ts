import { timingSafeEqual } from "node:crypto";

import { type QuotaScope, STUDIO_QUOTAS } from "@delegate/studio";
import { sql, type SQL } from "drizzle-orm";
import { z } from "zod";

import { isStudioEnabled } from "@/flags";

import type { ApiDeps } from "../api";
import type { AppDatabase } from "../db";
import type { DurableDeps } from "../durable";
import { reviveOrSweep } from "../durable";
import { getRunRecord } from "../runs";
import {
  type ContinuationEnv,
  type ContinuationMessage,
  ContinuationMessageSchema,
  type ContinueOutcome,
  onVercelDeployment,
} from "./continuation";
import { guardStudio, studioError, studioUnavailable } from "./http";

type Env = ContinuationEnv & Record<string, string | undefined>;

export const SWEEP_STALLED_LIMIT = 20;
export const CONTINUE_BODY_MAX_BYTES = 1_024;
export const QUEUE_MAX_DELIVERIES = 5;
export const QUEUE_RETRY_AFTER_SECONDS = 15;

const NO_STORE = { "Cache-Control": "no-store", "X-Robots-Tag": "noindex, nofollow" };

async function definerRows<T extends z.ZodType>(
  app: AppDatabase,
  row: T,
  query: SQL,
): Promise<z.infer<T>[]> {
  return app.db.transaction(async (tx) => {
    await tx.execute(sql`set local role delegate_app`);
    const result = await tx.execute(query);
    return z.object({ rows: z.array(row) }).parse(result).rows;
  });
}

const quotaRow = z.object({ allowed: z.boolean(), resets_at: z.coerce.date() });

export async function takeGlobalQuota(
  app: AppDatabase,
  scope: QuotaScope,
  subject: string,
): Promise<{ allowed: boolean; resetsAt: Date }> {
  const rule = STUDIO_QUOTAS[scope];
  const [row] = await definerRows(
    app,
    quotaRow,
    sql`select allowed, resets_at from take_studio_quota(${scope}, ${subject}, ${rule.windowSeconds}, ${rule.limit}, 1)`,
  );
  if (row === undefined) throw new Error("take_studio_quota returned no row");
  return { allowed: row.allowed, resetsAt: row.resets_at };
}

const targetRow = z.object({ workspace_id: z.uuid(), user_id: z.uuid(), mission: z.string() });

export async function continuationTarget(
  app: AppDatabase,
  runId: string,
): Promise<{ workspaceId: string; userId: string } | null> {
  const [row] = await definerRows(
    app,
    targetRow,
    sql`select workspace_id, user_id, mission from studio_continuation_target(${runId}::uuid)`,
  );
  return row === undefined ? null : { workspaceId: row.workspace_id, userId: row.user_id };
}

async function wakeAsOwner(
  app: AppDatabase,
  owner: { runId: string; workspaceId: string; userId: string },
  deps: DurableDeps,
): Promise<ContinueOutcome> {
  const record = await getRunRecord(app, owner.userId, owner.runId);
  if (record?.workspaceId !== owner.workspaceId) return "not_continuable";
  const woken = { scheduled: false };
  await reviveOrSweep(app, owner.userId, record, {
    ...deps,
    schedule: (task) => {
      woken.scheduled = true;
      deps.schedule(task);
    },
  });
  return woken.scheduled ? "continued" : "busy";
}

export async function continueStudioRun(
  app: AppDatabase,
  message: ContinuationMessage,
  deps: DurableDeps,
): Promise<ContinueOutcome> {
  const target = await continuationTarget(app, message.runId);
  if (target === null) return "not_continuable";
  return wakeAsOwner(app, { runId: message.runId, ...target }, deps);
}

export type ContinuationResult =
  | { kind: "invalid"; issues: string[] }
  | { kind: "rate_limited"; resetsAt: Date }
  | { kind: "done"; outcome: ContinueOutcome };

export async function processContinuation(
  payload: unknown,
  deps: Pick<ApiDeps, "app"> & DurableDeps,
): Promise<ContinuationResult> {
  const parsed = ContinuationMessageSchema.safeParse(payload);
  if (!parsed.success)
    return {
      kind: "invalid",
      issues: parsed.error.issues.map(
        (issue) => `${issue.path.join(".") || "body"}: ${issue.code}`,
      ),
    };
  const app = await deps.app();
  const quota = await takeGlobalQuota(app, "continue.run.minute", parsed.data.runId);
  if (!quota.allowed) return { kind: "rate_limited", resetsAt: quota.resetsAt };
  return { kind: "done", outcome: await continueStudioRun(app, parsed.data, deps) };
}

function retryAfter(resetsAt: Date, now: Date): string {
  return String(Math.max(1, Math.ceil((resetsAt.getTime() - now.getTime()) / 1_000)));
}

async function readSmallJson(
  request: Request,
): Promise<{ ok: true; body: unknown } | { ok: false }> {
  if (!(request.headers.get("content-type") ?? "").toLowerCase().startsWith("application/json"))
    return { ok: false };
  const declared = Number(request.headers.get("content-length") ?? "0");
  if (declared > CONTINUE_BODY_MAX_BYTES) return { ok: false };
  const text = await request.text();
  if (new TextEncoder().encode(text).byteLength > CONTINUE_BODY_MAX_BYTES) return { ok: false };
  try {
    return { ok: true, body: JSON.parse(text) as unknown };
  } catch {
    return { ok: false };
  }
}

export async function handleQueueDelivery(request: Request, deps: ApiDeps): Promise<Response> {
  const { handleCallback } = await import("@vercel/queue");
  const handler = handleCallback(
    async (payload: unknown) => {
      const result = await processContinuation(payload, deps);
      if (result.kind === "invalid")
        console.warn("studio continuation message refused", result.issues.join("; "));
    },
    {
      retry: (_error, metadata) =>
        metadata.deliveryCount >= QUEUE_MAX_DELIVERIES
          ? { acknowledge: true }
          : { afterSeconds: QUEUE_RETRY_AFTER_SECONDS },
    },
  );
  return handler(request);
}

export async function handleContinue(
  request: Request,
  deps: ApiDeps,
  env: Env = process.env,
): Promise<Response> {
  const guard = guardStudio(env, "queueContinuation");
  if (guard !== null) return guard;
  if (onVercelDeployment(env)) return handleQueueDelivery(request, deps);
  if (env.NODE_ENV === "production") return studioUnavailable();
  const body = await readSmallJson(request);
  if (!body.ok) return studioError(400, "invalid_request", "Send one JSON continuation message.");
  const result = await processContinuation(body.body, deps);
  if (result.kind === "invalid")
    return studioError(400, "invalid_request", "That is not a continuation message.", {
      issues: result.issues,
    });
  if (result.kind === "rate_limited")
    return studioError(
      429,
      "rate_limited",
      "This build was woken several times in the last minute; it will continue on its own.",
      { headers: { "Retry-After": retryAfter(result.resetsAt, new Date()) } },
    );
  return Response.json({ outcome: result.outcome }, { status: 200, headers: NO_STORE });
}

const retentionRow = z.object({
  purged_runs: z.coerce.number().int().nonnegative(),
  expired_projects: z.coerce.number().int().nonnegative(),
  expired_publications: z.coerce.number().int().nonnegative(),
});

const stalledRow = z.object({
  run_id: z.uuid(),
  workspace_id: z.uuid(),
  user_id: z.uuid(),
  mission: z.string(),
});

export interface SweepReport {
  retention: { purgedRuns: number; expiredProjects: number; expiredPublications: number };
  stalled: { checked: number; continued: number; failed: number; skipped: boolean };
}

export async function runRetentionSweep(app: AppDatabase): Promise<SweepReport["retention"]> {
  const [row] = await definerRows(
    app,
    retentionRow,
    sql`select purged_runs, expired_projects, expired_publications from run_retention_sweep()`,
  );
  if (row === undefined) throw new Error("run_retention_sweep returned no row");
  return {
    purgedRuns: row.purged_runs,
    expiredProjects: row.expired_projects,
    expiredPublications: row.expired_publications,
  };
}

export async function wakeStalledRuns(
  app: AppDatabase,
  deps: DurableDeps,
): Promise<Omit<SweepReport["stalled"], "skipped">> {
  const rows = await definerRows(
    app,
    stalledRow,
    sql`select run_id, workspace_id, user_id, mission from list_stalled_studio_runs(${SWEEP_STALLED_LIMIT})`,
  );
  const counts = { checked: rows.length, continued: 0, failed: 0 };
  for (const row of rows) {
    try {
      const outcome = await wakeAsOwner(
        app,
        { runId: row.run_id, workspaceId: row.workspace_id, userId: row.user_id },
        deps,
      );
      if (outcome === "continued") counts.continued += 1;
    } catch (error: unknown) {
      counts.failed += 1;
      console.error(
        "studio sweep could not wake a run",
        row.run_id,
        error instanceof Error ? error.name : "unknown",
      );
    }
  }
  return counts;
}

function bearerMatches(request: Request, secret: string): boolean {
  const presented = Buffer.from(request.headers.get("authorization") ?? "");
  const expected = Buffer.from(`Bearer ${secret}`);
  return presented.length === expected.length && timingSafeEqual(presented, expected);
}

export async function handleSweep(
  request: Request,
  deps: ApiDeps,
  env: Env = process.env,
): Promise<Response> {
  const secret = env.CRON_SECRET?.trim() ?? "";
  if (secret !== "" && !bearerMatches(request, secret))
    return studioError(401, "not_authorised", "This sweep needs the cron credential.");
  const app = await deps.app();
  const quota = await takeGlobalQuota(app, "sweep.global.window", "global");
  const now = deps.now?.() ?? new Date();
  if (!quota.allowed)
    return studioError(
      429,
      "rate_limited",
      "The sweep ran less than ten minutes ago; there is nothing to do yet.",
      { headers: { "Retry-After": retryAfter(quota.resetsAt, now) } },
    );
  const retention = await runRetentionSweep(app);
  const stalled = isStudioEnabled(env)
    ? { ...(await wakeStalledRuns(app, deps)), skipped: false }
    : { checked: 0, continued: 0, failed: 0, skipped: true };
  const report: SweepReport = { retention, stalled };
  return Response.json(report, { status: 200, headers: NO_STORE });
}
