import { getTaskRun } from "@delegate/db/agent-flows";

import { evaluateCondition, ExpressionError } from "@/lib/flows/expression";
import {
  type EdgePort,
  FLOW_LIMITS,
  type LoopBody,
  type StepConfig,
  type StepNode,
} from "@/lib/flows/graph";
import { type FlowScope, renderBody, renderTemplate, renderValue } from "@/lib/flows/template";

import type { AppDatabase } from "../db";
import type { GuestSession } from "../session";
import { awaitAgentOutcome, startFlowAgentRun } from "./agent-run";
import type { FlowDeps } from "./deps";
import { FlowHttpError } from "./http";
import { readTask, runTask, settleTaskRun, taskRunOf } from "./tasks";

export const AGENT_STEP_TIMEOUT_MS = 30 * 60 * 1000;
export const STEP_RECHECK_MS = 5_000;

export class StepFailure extends Error {
  override readonly name = "StepFailure";
}

export type StepResult =
  | { status: "done"; output: unknown; port: EdgePort }
  | { status: "pending"; recheckAt: Date }
  | { status: "waiting"; until: Date };

export interface NodeSecrets {
  url?: string;
  headers?: Record<string, string>;
}

export interface StepContext {
  app: AppDatabase;
  session: GuestSession;
  deps: FlowDeps;
  node: StepNode;
  scope: FlowScope;
  secrets: NodeSecrets;
  deadline: number;
  startedAt: Date;
  dispatched: Record<string, unknown> | null;
  items: ReadonlyMap<number, unknown>;
  itemDispatches: ReadonlyMap<number, Record<string, unknown>>;
  dispatch: (payload: Record<string, unknown>) => Promise<void>;
  recordItem: (index: number, output: unknown) => Promise<void>;
}

interface Dispatcher {
  dispatched: Record<string, unknown> | null;
  dispatch: (payload: Record<string, unknown>) => Promise<void>;
}

function done(output: unknown, port: EdgePort = "next"): StepResult {
  return { status: "done", output, port };
}

function pending(ctx: StepContext): StepResult {
  return { status: "pending", recheckAt: new Date(ctx.deps.now().getTime() + STEP_RECHECK_MS) };
}

function timedOut(ctx: StepContext): boolean {
  return ctx.deps.now().getTime() - ctx.startedAt.getTime() > AGENT_STEP_TIMEOUT_MS;
}

function stringField(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

async function agentStep(
  ctx: StepContext,
  config: Extract<StepConfig, { kind: "agent" }>,
  scope: FlowScope,
  dispatcher: Dispatcher,
): Promise<StepResult> {
  let runId = stringField(dispatcher.dispatched?.runId);
  if (runId === null) {
    const started = await startFlowAgentRun(
      ctx.app,
      ctx.session,
      config.agentId,
      renderTemplate(config.message, scope),
      ctx.deps.api,
      "workflow",
    );
    if (!started.ok) throw new StepFailure(started.error);
    runId = started.runId;
    await dispatcher.dispatch({ runId });
  }
  const outcome = await awaitAgentOutcome(ctx.app, ctx.session, runId, {
    until: ctx.deadline,
    pollMs: ctx.deps.pollMs,
    now: ctx.deps.now,
    sleep: ctx.deps.sleep,
  });
  if (outcome.status === "pending") {
    if (timedOut(ctx)) throw new StepFailure("The agent did not reply within 30 minutes.");
    return pending(ctx);
  }
  if (outcome.status === "failed") throw new StepFailure(outcome.error);
  return done({
    text: outcome.text,
    runId,
    model: outcome.model,
    durationMs: outcome.durationMs,
  });
}

async function taskStep(
  ctx: StepContext,
  config: Extract<StepConfig, { kind: "task" }>,
  dispatcher: Dispatcher,
): Promise<StepResult> {
  let taskRunId = stringField(dispatcher.dispatched?.taskRunId);
  if (taskRunId === null) {
    const task = await readTask(ctx.app, ctx.session, config.taskId);
    if (task === null) throw new StepFailure("The task no longer exists.");
    const run = await runTask(ctx.app, ctx.session, task, "workflow", ctx.deps);
    taskRunId = run.id;
    await dispatcher.dispatch({ taskRunId, runId: run.runId });
  }
  const left = Math.max(0, ctx.deadline - ctx.deps.now().getTime());
  const settled = await settleTaskRun(ctx.app, ctx.session, taskRunId, ctx.deps, left);
  const run =
    settled ??
    (await getTaskRun(ctx.app.db, ctx.session, taskRunId).then((row) =>
      row === null ? null : taskRunOf(row),
    ));
  if (run === null) throw new StepFailure("The task run no longer exists.");
  if (run.status === "failed") throw new StepFailure(run.error ?? "The task failed.");
  if (run.status !== "done") {
    if (timedOut(ctx)) throw new StepFailure("The task did not finish within 30 minutes.");
    return pending(ctx);
  }
  return done({
    text: run.output?.text ?? "",
    data: run.output?.data ?? null,
    taskRunId,
    runId: run.runId,
    model: run.model,
  });
}

function parseBody(text: string, contentType: string, capture: "json" | "text"): unknown {
  if (capture === "text") return text;
  if (text.trim() === "") return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    if (contentType.includes("json")) throw new StepFailure("The response is not valid JSON.");
    return text;
  }
}

async function httpStep(
  ctx: StepContext,
  config: Extract<StepConfig, { kind: "http" }>,
  scope: FlowScope,
): Promise<StepResult> {
  const headers: Record<string, string> = {};
  for (const header of config.headers) headers[header.name] = renderTemplate(header.value, scope);
  for (const [name, value] of Object.entries(ctx.secrets.headers ?? {})) headers[name] = value;
  const body = config.method === "GET" ? null : renderBody(config.body, scope);
  if (
    body !== null &&
    body !== "" &&
    !Object.keys(headers).some((name) => name.toLowerCase() === "content-type")
  )
    headers["content-type"] =
      body.trim().startsWith("{") || body.trim().startsWith("[")
        ? "application/json"
        : "text/plain";
  const url = renderTemplate(config.url, scope).trim();
  let response;
  try {
    response = await ctx.deps.http({
      method: config.method,
      url,
      headers,
      body: body === "" ? null : body,
    });
  } catch (error) {
    if (error instanceof FlowHttpError) throw new StepFailure(error.message);
    throw error;
  }
  if (response.status >= 400)
    throw new StepFailure(
      `${config.method} ${new URL(url).hostname} answered HTTP ${String(response.status)}.`,
    );
  return done({
    status: response.status,
    contentType: response.contentType,
    body: parseBody(response.body, response.contentType, config.capture),
    truncated: response.truncated,
  });
}

function workflowName(scope: FlowScope): string {
  const name = (scope.workflow as { name?: unknown } | undefined)?.name;
  return typeof name === "string" ? name : "update";
}

function notificationBody(
  channel: "slack" | "discord" | "webhook",
  text: string,
  scope: FlowScope,
) {
  if (channel === "slack") return JSON.stringify({ text });
  if (channel === "discord")
    return JSON.stringify({ content: text.slice(0, 2000), allowed_mentions: { parse: [] } });
  const workflow = scope.workflow as { id?: unknown; name?: unknown } | undefined;
  const run = scope.run as { id?: unknown } | undefined;
  return JSON.stringify({
    text,
    workflow: { id: workflow?.id, name: workflow?.name },
    runId: run?.id,
  });
}

async function notifyStep(
  ctx: StepContext,
  config: Extract<StepConfig, { kind: "notify" }>,
  scope: FlowScope,
): Promise<StepResult> {
  const text = renderTemplate(config.text, scope).slice(0, 4000);
  if (config.channel === "email") {
    if (ctx.deps.email === null) throw new StepFailure("Email is not configured on this server.");
    if (config.to === null) throw new StepFailure("The email step has no recipient.");
    await ctx.deps.email.send({
      to: config.to,
      subject: `Workflow: ${workflowName(scope)}`.slice(0, 200),
      text,
    });
    return done({ channel: "email", delivered: true });
  }
  const url = ctx.secrets.url;
  if (url === undefined) throw new StepFailure("The notification has no webhook URL saved.");
  let response;
  try {
    response = await ctx.deps.http({
      method: "POST",
      url,
      headers: { "content-type": "application/json" },
      body: notificationBody(config.channel, text, scope),
    });
  } catch (error) {
    if (error instanceof FlowHttpError) throw new StepFailure(error.message);
    throw error;
  }
  if (response.status >= 300)
    throw new StepFailure(
      `The ${config.channel} webhook answered HTTP ${String(response.status)}.`,
    );
  return done({ channel: config.channel, status: response.status, delivered: true });
}

function transformStep(
  config: Extract<StepConfig, { kind: "transform" }>,
  scope: FlowScope,
): StepResult {
  const output: Record<string, unknown> = {};
  for (const field of config.fields) output[field.name] = renderValue(field.value, scope);
  return done(output);
}

async function dataStep(
  ctx: StepContext,
  config: Extract<StepConfig, { kind: "data" }>,
  scope: FlowScope,
): Promise<StepResult> {
  const port = ctx.deps.data();
  if (port === null) throw new StepFailure("Project data is not available on this server.");
  const raw = renderValue(config.payload, scope);
  let payload: unknown = raw;
  if (typeof raw === "string" && raw.trim() !== "") {
    try {
      payload = JSON.parse(raw) as unknown;
    } catch {
      throw new StepFailure("The data payload is not valid JSON.");
    }
  }
  const output = await port.run(ctx.session, {
    projectId: config.projectId,
    table: config.table,
    action: config.action,
    payload,
  });
  return done(output);
}

async function bodyStep(
  ctx: StepContext,
  body: LoopBody,
  scope: FlowScope,
  dispatcher: Dispatcher,
): Promise<StepResult> {
  switch (body.kind) {
    case "agent":
      return agentStep(ctx, body, scope, dispatcher);
    case "task":
      return taskStep(ctx, body, dispatcher);
    case "http":
      return httpStep(ctx, body, scope);
    case "notify":
      return notifyStep(ctx, body, scope);
    case "transform":
      return transformStep(body, scope);
  }
}

async function loopStep(
  ctx: StepContext,
  config: Extract<StepConfig, { kind: "loop" }>,
): Promise<StepResult> {
  const items = renderValue(config.items, ctx.scope);
  if (!Array.isArray(items)) throw new StepFailure("The loop's items are not a list.");
  const limit = Math.min(config.max, FLOW_LIMITS.loopItems);
  const chosen: unknown[] = items.slice(0, limit);
  const results = new Map(ctx.items);
  for (let index = 0; index < chosen.length; index += 1) {
    if (results.has(index)) continue;
    if (ctx.deps.now().getTime() >= ctx.deadline) return pending(ctx);
    const scope = { ...ctx.scope, loop: { item: chosen[index], index, count: chosen.length } };
    const result = await bodyStep(ctx, config.body, scope, {
      dispatched: ctx.itemDispatches.get(index) ?? null,
      dispatch: (payload) => ctx.dispatch({ ...payload, index }),
    });
    if (result.status !== "done") return result;
    await ctx.recordItem(index, result.output);
    results.set(index, result.output);
  }
  return done({
    count: chosen.length,
    skipped: Math.max(0, items.length - chosen.length),
    results: chosen.map((_item, index) => results.get(index) ?? null),
  });
}

export async function runStep(ctx: StepContext): Promise<StepResult> {
  const config = ctx.node.step;
  const dispatcher = { dispatched: ctx.dispatched, dispatch: ctx.dispatch };
  switch (config.kind) {
    case "agent":
      return agentStep(ctx, config, ctx.scope, dispatcher);
    case "task":
      return taskStep(ctx, config, dispatcher);
    case "http":
      return httpStep(ctx, config, ctx.scope);
    case "notify":
      return notifyStep(ctx, config, ctx.scope);
    case "transform":
      return transformStep(config, ctx.scope);
    case "data":
      return dataStep(ctx, config, ctx.scope);
    case "loop":
      return loopStep(ctx, config);
    case "wait":
      return {
        status: "waiting",
        until: new Date(ctx.deps.now().getTime() + config.seconds * 1000),
      };
    case "condition":
      try {
        const result = evaluateCondition(config.expression, ctx.scope);
        return done({ result }, result ? "true" : "false");
      } catch (error) {
        if (error instanceof ExpressionError) throw new StepFailure(error.message);
        throw error;
      }
  }
}

export function stepInput(node: StepNode, scope: FlowScope): Record<string, unknown> {
  const config = node.step;
  switch (config.kind) {
    case "agent":
      return { agentId: config.agentId, message: renderTemplate(config.message, scope) };
    case "task":
      return { taskId: config.taskId };
    case "http":
      return {
        method: config.method,
        url: renderTemplate(config.url, scope),
        headers: [...config.headers.map((header) => header.name), ...config.secretHeaders],
        body: config.method === "GET" ? null : renderBody(config.body, scope),
      };
    case "notify":
      return { channel: config.channel, text: renderTemplate(config.text, scope) };
    case "condition":
      return { expression: config.expression };
    case "loop": {
      const items = renderValue(config.items, scope);
      return {
        items: Array.isArray(items) ? items.length : null,
        max: config.max,
        body: config.body.kind,
      };
    }
    case "transform":
      return { fields: config.fields.map((field) => field.name) };
    case "wait":
      return { seconds: config.seconds };
    case "data":
      return { projectId: config.projectId, table: config.table, action: config.action };
  }
}
