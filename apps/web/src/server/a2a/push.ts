import { randomBytes } from "node:crypto";

import { a2aPushConfigs, withTenant } from "@delegate/db";
import { A2A_CONTENT_TYPE, taskFromRun } from "@delegate/interop/a2a";
import type { RunEvent } from "@delegate/runtime";
import type { ResolveDns } from "@delegate/runtime/security";
import { STANDARD_WEBHOOK_HEADERS, WEBHOOK_HEADERS } from "@delegate/sdk/contract";
import { signWebhookPayload, standardWebhookSignature } from "@delegate/sdk/webhooks";
import { and, asc, eq, isNull, lt } from "drizzle-orm";
import { z } from "zod";

import type { AppDatabase } from "../db";
import type { SecretBox } from "../secrets";
import { WEBHOOK_USER_AGENT } from "../webhooks/dispatch";
import { storedRun, terminalWebhookType } from "../webhooks/payload";
import { type WebhookRuntime, webhookRuntime } from "../webhooks/runtime";
import { assertPublicHost, validateWebhookUrl, WebhookUrlError } from "../webhooks/url";

export const MAX_PUSH_CONFIGS_PER_TASK = 5;
export const PUSH_MAX_ATTEMPTS = 3;
export const PUSH_RETRY_DELAYS_MS = [2_000, 10_000] as const;
export const PUSH_TOKEN_PREFIX = "dlgap_";
export const PUSH_EVENT = "a2a.task";
const PUSH_TOKEN_PATTERN = /^[\x21-\x7e]{16,256}$/;

export type PushConfigProblem = "invalid_url" | "invalid_token" | "unavailable" | "limit";

export class PushConfigError extends Error {
  override readonly name = "PushConfigError";
  constructor(
    readonly problem: PushConfigProblem,
    message: string,
  ) {
    super(message);
  }
}

export interface PushScope {
  runId: string;
  workspaceId: string;
  userId: string;
}

export interface PushConfigView {
  id: string;
  taskId: string;
  url: string;
}

export interface NewPushConfig {
  url: string;
  token?: string | undefined;
  contextId: string;
  origin: string;
}

export interface PushDeps {
  box: SecretBox | null;
  resolveDns: ResolveDns;
}

function view(row: { id: string; runId: string; url: string }): PushConfigView {
  return { id: row.id, taskId: row.runId, url: row.url };
}

export async function checkPushUrl(raw: string, deps: PushDeps): Promise<URL> {
  if (deps.box === null)
    throw new PushConfigError(
      "unavailable",
      "Push notifications need DELEGATE_ENCRYPTION_KEY on this deployment.",
    );
  try {
    const url = validateWebhookUrl(raw);
    await assertPublicHost(url, deps.resolveDns);
    return url;
  } catch (error) {
    if (error instanceof WebhookUrlError)
      throw new PushConfigError("invalid_url", error.message.replace("webhook", "push"));
    throw error;
  }
}

export async function createPushConfig(
  app: AppDatabase,
  scope: PushScope,
  config: NewPushConfig,
  deps: PushDeps,
): Promise<PushConfigView & { token: string }> {
  const url = await checkPushUrl(config.url, deps);
  if (deps.box === null) throw new PushConfigError("unavailable", "Push notifications are off.");
  if (config.token !== undefined && !PUSH_TOKEN_PATTERN.test(config.token))
    throw new PushConfigError(
      "invalid_token",
      "The push token must be 16 to 256 printable ASCII characters.",
    );
  const token = config.token ?? `${PUSH_TOKEN_PREFIX}${randomBytes(32).toString("base64url")}`;
  const id = crypto.randomUUID();
  const box = deps.box;
  return withTenant(app.db, scope.userId, async (tx) => {
    const existing = await tx
      .select({ id: a2aPushConfigs.id })
      .from(a2aPushConfigs)
      .where(eq(a2aPushConfigs.runId, scope.runId));
    if (existing.length >= MAX_PUSH_CONFIGS_PER_TASK)
      throw new PushConfigError(
        "limit",
        `A task can have at most ${String(MAX_PUSH_CONFIGS_PER_TASK)} push configs.`,
      );
    const [row] = await tx
      .insert(a2aPushConfigs)
      .values({
        id,
        workspaceId: scope.workspaceId,
        runId: scope.runId,
        url: url.href,
        origin: config.origin,
        contextId: config.contextId,
        tokenCiphertext: box.seal(token, id),
      })
      .returning({ id: a2aPushConfigs.id, runId: a2aPushConfigs.runId, url: a2aPushConfigs.url });
    if (row === undefined) throw new Error("push config insert returned no row");
    return { ...view(row), token };
  });
}

export async function listPushConfigs(
  app: AppDatabase,
  scope: PushScope,
): Promise<PushConfigView[]> {
  const rows = await withTenant(app.db, scope.userId, (tx) =>
    tx
      .select({ id: a2aPushConfigs.id, runId: a2aPushConfigs.runId, url: a2aPushConfigs.url })
      .from(a2aPushConfigs)
      .where(
        and(
          eq(a2aPushConfigs.runId, scope.runId),
          eq(a2aPushConfigs.workspaceId, scope.workspaceId),
        ),
      )
      .orderBy(asc(a2aPushConfigs.createdAt)),
  );
  return rows.map(view);
}

export async function deletePushConfig(
  app: AppDatabase,
  scope: PushScope,
  configId: string,
): Promise<boolean> {
  if (!z.uuid().safeParse(configId).success) return false;
  const rows = await withTenant(app.db, scope.userId, (tx) =>
    tx
      .delete(a2aPushConfigs)
      .where(
        and(
          eq(a2aPushConfigs.id, configId),
          eq(a2aPushConfigs.runId, scope.runId),
          eq(a2aPushConfigs.workspaceId, scope.workspaceId),
        ),
      )
      .returning({ id: a2aPushConfigs.id }),
  );
  return rows.length === 1;
}

interface Outcome {
  summary?: string;
  error?: { code: string; message: string };
}

function outcomeOf(event: RunEvent): Outcome {
  if (event.type === "run.completed") return { summary: event.payload.summary };
  if (event.type === "run.failed") return { error: event.payload.error };
  return {};
}

interface DueConfig {
  id: string;
  url: string;
  origin: string;
  contextId: string;
  tokenCiphertext: string;
  attempts: number;
}

async function dueConfigs(app: AppDatabase, scope: PushScope): Promise<DueConfig[]> {
  return withTenant(app.db, scope.userId, (tx) =>
    tx
      .select({
        id: a2aPushConfigs.id,
        url: a2aPushConfigs.url,
        origin: a2aPushConfigs.origin,
        contextId: a2aPushConfigs.contextId,
        tokenCiphertext: a2aPushConfigs.tokenCiphertext,
        attempts: a2aPushConfigs.attempts,
      })
      .from(a2aPushConfigs)
      .where(
        and(
          eq(a2aPushConfigs.runId, scope.runId),
          isNull(a2aPushConfigs.deliveredAt),
          lt(a2aPushConfigs.attempts, PUSH_MAX_ATTEMPTS),
        ),
      ),
  );
}

async function pushOnce(
  app: AppDatabase,
  scope: PushScope,
  outcome: Outcome,
  runtime: WebhookRuntime,
): Promise<number> {
  const box = runtime.box();
  if (box === null) return 0;
  const configs = await dueConfigs(app, scope);
  if (configs.length === 0) return 0;
  const run = await withTenant(app.db, scope.userId, (tx) => storedRun(tx, scope.runId, outcome));
  if (run === null) return 0;
  let pending = 0;
  for (const config of configs) {
    const token = box.open(config.tokenCiphertext, config.id);
    const task = taskFromRun(
      { ...run, deliverable: null },
      { contextId: config.contextId, webUrl: `${config.origin}/runs/${run.id}` },
    );
    const body = JSON.stringify({ task });
    const timestamp = Math.floor(runtime.now().getTime() / 1000);
    const outcomeOfSend = await runtime.transport({
      url: config.url,
      body,
      headers: {
        "content-type": A2A_CONTENT_TYPE,
        "user-agent": WEBHOOK_USER_AGENT,
        "x-a2a-notification-token": token,
        [WEBHOOK_HEADERS.event]: PUSH_EVENT,
        [WEBHOOK_HEADERS.delivery]: config.id,
        [WEBHOOK_HEADERS.timestamp]: String(timestamp),
        [WEBHOOK_HEADERS.signature]: await signWebhookPayload(token, timestamp, body),
        [STANDARD_WEBHOOK_HEADERS.id]: config.id,
        [STANDARD_WEBHOOK_HEADERS.timestamp]: String(timestamp),
        [STANDARD_WEBHOOK_HEADERS.signature]: await standardWebhookSignature(
          token,
          config.id,
          timestamp,
          body,
        ),
      },
    });
    const status = outcomeOfSend.kind === "response" ? outcomeOfSend.status : null;
    const delivered = status !== null && status >= 200 && status < 300;
    if (!delivered) pending += 1;
    await withTenant(app.db, scope.userId, (tx) =>
      tx
        .update(a2aPushConfigs)
        .set({
          attempts: config.attempts + 1,
          lastStatus: status,
          ...(delivered ? { deliveredAt: runtime.now() } : {}),
        })
        .where(eq(a2aPushConfigs.id, config.id)),
    );
  }
  return pending;
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function deliverTaskPushes(
  app: AppDatabase,
  scope: PushScope,
  outcome: Outcome,
  runtime: WebhookRuntime = webhookRuntime(),
): Promise<void> {
  let pending = await pushOnce(app, scope, outcome, runtime);
  for (const delay of PUSH_RETRY_DELAYS_MS) {
    if (pending === 0) return;
    await wait(delay);
    pending = await pushOnce(app, scope, outcome, runtime);
  }
}

export function pushTaskUpdates(app: AppDatabase, scope: PushScope, event: RunEvent): void {
  if (terminalWebhookType(event) === null) return;
  const runtime = webhookRuntime();
  if (!runtime.taskPushes()) return;
  const target = { runId: scope.runId, workspaceId: scope.workspaceId, userId: scope.userId };
  runtime.schedule(() =>
    deliverTaskPushes(app, target, outcomeOf(event), runtime).catch((error: unknown) => {
      console.error(
        "a2a push failed",
        scope.runId,
        error instanceof Error ? error.name : "unknown",
      );
    }),
  );
}
