import { runEvents, withTenant } from "@delegate/db";
import {
  type IntegrationExtrasSchema,
  IntegrationResumeRequestedPayloadSchema,
  type RunEvent,
} from "@delegate/runtime";
import { and, eq, inArray } from "drizzle-orm";
import { z } from "zod";

import { isInteropEnabled } from "@/flags";

import type { AppDatabase } from "../db";
import { WEBHOOK_USER_AGENT } from "../webhooks/dispatch";
import { type WebhookRuntime, webhookRuntime } from "../webhooks/runtime";

export const GHL_PROVIDER = "gohighlevel" as const;
export const GHL_RESUME_HOSTS = ["services.leadconnectorhq.com", "rest.gohighlevel.com"] as const;
export const GHL_RESUME_ATTEMPTS = 3;
export const GHL_RESUME_RETRY_DELAYS_MS = [2_000, 10_000] as const;
export const GHL_REPLY_MAX_CHARS = 4_000;

export type GhlResumeCheck =
  { ok: true; url: URL } | { ok: false; host: string | null; reason: string };

export function checkGhlResumeUrl(raw: string): GhlResumeCheck {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return { ok: false, host: null, reason: "The resume URL is not a URL." };
  }
  const host = url.hostname.toLowerCase();
  const known: readonly string[] = GHL_RESUME_HOSTS;
  if (url.protocol !== "https:")
    return { ok: false, host, reason: "The resume URL must use https." };
  if (!known.includes(host))
    return { ok: false, host, reason: "The resume URL must be on a HighLevel host." };
  if (url.username !== "" || url.password !== "")
    return { ok: false, host, reason: "The resume URL must not carry a user name or password." };
  if (url.port !== "")
    return { ok: false, host, reason: "The resume URL must use the default https port." };
  if (url.search !== "" || url.hash !== "")
    return {
      ok: false,
      host,
      reason: "The resume URL must not carry a query or fragment, which could hold a credential.",
    };
  return { ok: true, url };
}

export interface GhlResume {
  runId: string;
  status: "completed" | "failed";
  reply: string | null;
  error?: string | undefined;
  url: string;
  origin: string;
  extras: z.infer<typeof IntegrationExtrasSchema>;
}

export type GhlResumeOutcome = { sent: true; status: number } | { sent: false; reason: string };

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function resumeGhlWorkflow(
  resume: GhlResume,
  runtime: WebhookRuntime = webhookRuntime(),
): Promise<GhlResumeOutcome> {
  const checked = checkGhlResumeUrl(resume.url);
  if (!checked.ok) return { sent: false, reason: checked.reason };
  const body = JSON.stringify({
    ...resume.extras,
    status: resume.status,
    reply: resume.reply,
    ...(resume.error === undefined ? {} : { error: resume.error }),
    runId: resume.runId,
    runUrl: `${resume.origin}/runs/${resume.runId}`,
  });
  let reason = "HighLevel did not accept the resume call.";
  for (let attempt = 0; attempt < GHL_RESUME_ATTEMPTS; attempt += 1) {
    if (attempt > 0) await wait(GHL_RESUME_RETRY_DELAYS_MS[attempt - 1] ?? 10_000);
    const outcome = await runtime.transport({
      url: checked.url.href,
      body,
      headers: { "content-type": "application/json", "user-agent": WEBHOOK_USER_AGENT },
    });
    if (outcome.kind === "blocked") return { sent: false, reason: outcome.problem };
    if (outcome.kind === "response" && outcome.status >= 200 && outcome.status < 300)
      return { sent: true, status: outcome.status };
    reason =
      outcome.kind === "response"
        ? `HighLevel answered ${String(outcome.status)}.`
        : `The resume call failed (${outcome.kind}).`;
  }
  return { sent: false, reason };
}

export interface ResumeScope {
  runId: string;
  workspaceId: string;
  userId: string;
}

const ReplyContentSchema = z.object({ text: z.string() });

function replyFrom(rows: { type: string; payload: unknown }[], runId: string): string | null {
  for (const row of rows) {
    if (row.type !== "artifact.created") continue;
    const artifact = z
      .object({ artifactId: z.string(), content: z.unknown() })
      .safeParse(row.payload);
    if (!artifact.success || artifact.data.artifactId !== `${runId}_agent_reply`) continue;
    const content = ReplyContentSchema.safeParse(artifact.data.content);
    if (content.success) return content.data.text.slice(0, GHL_REPLY_MAX_CHARS);
  }
  return null;
}

export async function deliverIntegrationResumes(
  app: AppDatabase,
  scope: ResumeScope,
  event: RunEvent,
  runtime: WebhookRuntime = webhookRuntime(),
): Promise<GhlResumeOutcome[]> {
  const rows = await withTenant(app.db, scope.userId, (tx) =>
    tx
      .select({ type: runEvents.type, payload: runEvents.payload })
      .from(runEvents)
      .where(
        and(
          eq(runEvents.runId, scope.runId),
          inArray(runEvents.type, ["integration.resume.requested", "artifact.created"]),
        ),
      ),
  );
  const requests = rows
    .filter((row) => row.type === "integration.resume.requested")
    .map((row) => IntegrationResumeRequestedPayloadSchema.safeParse(row.payload))
    .flatMap((parsed) => (parsed.success ? [parsed.data] : []));
  if (requests.length === 0) return [];
  const completed = event.type === "run.completed";
  const reply = completed
    ? (replyFrom(rows, scope.runId) ?? event.payload.summary.slice(0, GHL_REPLY_MAX_CHARS))
    : null;
  const outcomes: GhlResumeOutcome[] = [];
  for (const request of requests) {
    const outcome = await resumeGhlWorkflow(
      {
        runId: scope.runId,
        status: completed ? "completed" : "failed",
        reply,
        ...(event.type === "run.failed" ? { error: event.payload.error.message } : {}),
        url: request.url,
        origin: request.origin,
        extras: request.extras,
      },
      runtime,
    );
    if (!outcome.sent) console.error("gohighlevel resume failed", scope.runId, outcome.reason);
    outcomes.push(outcome);
  }
  return outcomes;
}

export function ghlEnabled(): boolean {
  return isInteropEnabled("gohighlevel", process.env);
}

export function resumeIntegrations(app: AppDatabase, scope: ResumeScope, event: RunEvent): void {
  if (event.type !== "run.completed" && event.type !== "run.failed") return;
  if (!ghlEnabled()) return;
  const runtime = webhookRuntime();
  const target = { runId: scope.runId, workspaceId: scope.workspaceId, userId: scope.userId };
  runtime.schedule(async () => {
    await deliverIntegrationResumes(app, target, event, runtime).catch((error: unknown) => {
      console.error(
        "gohighlevel resume failed",
        scope.runId,
        error instanceof Error ? error.name : "unknown",
      );
    });
  });
}
