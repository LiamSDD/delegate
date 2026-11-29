import {
  type AgentWorkflowRow,
  archiveAgentWorkflow,
  createAgentWorkflow,
  getAgentWorkflow,
  listAgentWorkflows,
  rotateWorkflowEntryToken,
  updateAgentWorkflow,
  type WorkflowWrite,
} from "@delegate/db/agent-flows";
import type { SecretBox } from "@delegate/runtime/server";
import { z } from "zod";

import {
  FLOW_LIMITS,
  type FlowGraph,
  FlowGraphSchema,
  type SecretHints,
  SecretHintsSchema,
  type SecretInput,
  type StepNode,
  triggerOf,
  type TriggerConfig,
  TriggerConfigSchema,
  type WorkflowDraft,
} from "@/lib/flows/graph";
import { nextScheduledTick } from "@/lib/flows/schedule";

import { agentStore } from "../agents/store";
import type { AppDatabase } from "../db";
import type { GuestSession } from "../session";
import { validateWebhookUrl, WebhookUrlError } from "../webhooks/url";
import type { FlowDeps } from "./deps";
import type { NodeSecrets } from "./steps";
import { readTask } from "./tasks";

export interface Workflow {
  id: string;
  agentId: string;
  workspaceId: string;
  name: string;
  enabled: boolean;
  version: number;
  graph: FlowGraph;
  trigger: TriggerConfig;
  secretHints: SecretHints;
  entryTokenPrefix: string | null;
  nextRunAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export class WorkflowInputError extends Error {
  override readonly name = "WorkflowInputError";
  constructor(readonly issues: string[]) {
    super(issues[0] ?? "The workflow is not valid.");
  }
}

const SealedSchema = z.record(
  z.string(),
  z.strictObject({
    url: z.string().optional(),
    headers: z.string().optional(),
    signingSecret: z.string().optional(),
  }),
);
type Sealed = z.infer<typeof SealedSchema>;

export function workflowOf(row: AgentWorkflowRow): Workflow | null {
  const graph = FlowGraphSchema.safeParse(row.graph);
  const trigger = TriggerConfigSchema.safeParse(row.trigger);
  if (!graph.success || !trigger.success) return null;
  return {
    id: row.id,
    agentId: row.agentId,
    workspaceId: row.workspaceId,
    name: row.name,
    enabled: row.enabled,
    version: row.version,
    graph: graph.data,
    trigger: trigger.data,
    secretHints: SecretHintsSchema.catch({}).parse(row.secretHints),
    entryTokenPrefix: row.entryTokenPrefix,
    nextRunAt: row.nextRunAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function sealContext(
  workspaceId: string,
  nodeId: string,
  field: "url" | "headers" | "signing",
): string {
  return `agent-flow:${workspaceId}:${nodeId}:${field}`;
}

export function openSigningSecret(
  row: Pick<AgentWorkflowRow, "secrets" | "workspaceId">,
  nodeId: string,
  box: SecretBox | null,
): string | null {
  const sealed = SealedSchema.catch({}).parse(row.secrets)[nodeId]?.signingSecret;
  if (sealed === undefined || box === null) return null;
  return box.open(sealed, sealContext(row.workspaceId, nodeId, "signing"));
}

function secretHint(secret: string): string {
  return `…${secret.slice(-4)}`;
}

function prepareSigningSecret(
  workspaceId: string,
  graph: FlowGraph,
  input: SecretInput,
  previous: { secrets: Sealed; hints: SecretHints },
  box: SecretBox | null,
  enabled: boolean,
  issues: string[],
): { nodeId: string; sealed: string; hint: string } | null {
  const trigger = triggerOf(graph);
  if (trigger.trigger.kind !== "webhook") return null;
  const scheme = trigger.trigger.verify ?? "none";
  if (scheme === "none") return null;
  const fresh = input[trigger.id]?.signingSecret;
  if (fresh !== undefined) {
    if (box === null) {
      issues.push(
        `${trigger.label}: signing secrets cannot be saved because DELEGATE_ENCRYPTION_KEY is not set on this server.`,
      );
      return null;
    }
    return {
      nodeId: trigger.id,
      sealed: box.seal(fresh, sealContext(workspaceId, trigger.id, "signing")),
      hint: secretHint(fresh),
    };
  }
  const before = previous.secrets[trigger.id]?.signingSecret;
  if (before !== undefined)
    return {
      nodeId: trigger.id,
      sealed: before,
      hint: previous.hints[trigger.id]?.signingSecret ?? "saved",
    };
  if (enabled) issues.push(`${trigger.label}: paste the signing secret the sender uses.`);
  return null;
}

export function openNodeSecrets(
  row: Pick<AgentWorkflowRow, "secrets" | "workspaceId">,
  nodeId: string,
  box: SecretBox | null,
): NodeSecrets {
  const sealed = SealedSchema.catch({}).parse(row.secrets)[nodeId];
  if (sealed === undefined || box === null) return {};
  const secrets: NodeSecrets = {};
  if (sealed.url !== undefined)
    secrets.url = box.open(sealed.url, sealContext(row.workspaceId, nodeId, "url"));
  if (sealed.headers !== undefined)
    secrets.headers = z
      .record(z.string(), z.string())
      .parse(JSON.parse(box.open(sealed.headers, sealContext(row.workspaceId, nodeId, "headers"))));
  return secrets;
}

const SLACK_HOSTS = new Set(["hooks.slack.com"]);
const DISCORD_HOSTS = new Set([
  "discord.com",
  "discordapp.com",
  "ptb.discord.com",
  "canary.discord.com",
]);

function notifyUrlProblem(channel: "slack" | "discord" | "webhook", raw: string): string | null {
  let url: URL;
  try {
    url = validateWebhookUrl(raw);
  } catch (error) {
    return error instanceof WebhookUrlError ? error.message : "The webhook URL is not valid.";
  }
  if (channel === "slack" && !SLACK_HOSTS.has(url.hostname))
    return "A Slack incoming webhook starts with https://hooks.slack.com/.";
  if (
    channel === "discord" &&
    (!DISCORD_HOSTS.has(url.hostname) || !url.pathname.startsWith("/api/webhooks/"))
  )
    return "A Discord webhook starts with https://discord.com/api/webhooks/.";
  return null;
}

function urlHint(raw: string): string {
  const url = new URL(raw);
  return `${url.hostname}/…${raw.slice(-4)}`;
}

interface PreparedSecrets {
  secrets: Sealed;
  hints: SecretHints;
}

function prepareSecrets(
  workspaceId: string,
  graph: FlowGraph,
  input: SecretInput,
  previous: { secrets: Sealed; hints: SecretHints },
  box: SecretBox | null,
  enabled: boolean,
): PreparedSecrets {
  const issues: string[] = [];
  const secrets: Sealed = {};
  const hints: SecretHints = {};
  const steps = graph.nodes.filter((node): node is StepNode => node.kind === "step");
  for (const node of steps) {
    const fresh = input[node.id];
    const before = previous.secrets[node.id];
    const hintBefore = previous.hints[node.id];
    const config = node.step.kind === "loop" ? node.step.body : node.step;
    const wantsUrl = config.kind === "notify" && config.channel !== "email";
    const headerNames = config.kind === "http" ? config.secretHeaders : [];
    const entry: Sealed[string] = {};
    const hint: SecretHints[string] = {};
    if (wantsUrl) {
      if (fresh?.url !== undefined) {
        const problem = notifyUrlProblem(
          config.channel === "email" ? "webhook" : config.channel,
          fresh.url,
        );
        if (problem !== null) issues.push(`${node.label}: ${problem}`);
        else if (box === null)
          issues.push(
            `${node.label}: webhook URLs are secrets and cannot be saved because DELEGATE_ENCRYPTION_KEY is not set on this server.`,
          );
        else {
          entry.url = box.seal(fresh.url, sealContext(workspaceId, node.id, "url"));
          hint.url = urlHint(fresh.url);
        }
      } else if (before?.url !== undefined) {
        entry.url = before.url;
        if (hintBefore?.url !== undefined) hint.url = hintBefore.url;
      } else if (enabled) issues.push(`${node.label}: paste the webhook URL to send to.`);
    }
    if (headerNames.length > 0) {
      let values: Record<string, string> | undefined = fresh?.headers;
      if (values === undefined && before?.headers !== undefined && box !== null) {
        values = z
          .record(z.string(), z.string())
          .parse(
            JSON.parse(box.open(before.headers, sealContext(workspaceId, node.id, "headers"))),
          );
      }
      const kept: Record<string, string> = {};
      for (const name of headerNames) {
        const value = fresh?.headers?.[name] ?? values?.[name];
        if (value === undefined) {
          if (enabled) issues.push(`${node.label}: give the secret header ${name} a value.`);
        } else kept[name] = value;
      }
      if (box === null && Object.keys(kept).length > 0)
        issues.push(
          `${node.label}: secret headers cannot be saved because DELEGATE_ENCRYPTION_KEY is not set on this server.`,
        );
      else if (box !== null && Object.keys(kept).length === headerNames.length) {
        entry.headers = box.seal(
          JSON.stringify(kept),
          sealContext(workspaceId, node.id, "headers"),
        );
        hint.headers = [...headerNames];
      }
    }
    if (Object.keys(entry).length > 0) secrets[node.id] = entry;
    if (Object.keys(hint).length > 0) hints[node.id] = hint;
  }
  const signing = prepareSigningSecret(workspaceId, graph, input, previous, box, enabled, issues);
  if (signing !== null) {
    secrets[signing.nodeId] = { ...secrets[signing.nodeId], signingSecret: signing.sealed };
    hints[signing.nodeId] = { ...hints[signing.nodeId], signingSecret: signing.hint };
  }
  if (issues.length > 0) throw new WorkflowInputError(issues);
  return { secrets, hints };
}

async function referenceProblems(
  app: AppDatabase,
  session: GuestSession,
  graph: FlowGraph,
  deps: FlowDeps,
): Promise<string[]> {
  const issues: string[] = [];
  const agents = new Set((await agentStore(app, session).list()).map((agent) => agent.id));
  for (const node of graph.nodes) {
    if (node.kind === "trigger") {
      if (
        node.trigger.kind === "event" &&
        node.trigger.agentId !== null &&
        !agents.has(node.trigger.agentId)
      )
        issues.push(`${node.label}: pick an agent from this workspace.`);
      if (node.trigger.kind === "event" && node.trigger.taskId !== null) {
        const task = await readTask(app, session, node.trigger.taskId);
        if (task === null) issues.push(`${node.label}: pick a task from this workspace.`);
      }
      continue;
    }
    const config = node.step.kind === "loop" ? node.step.body : node.step;
    if (config.kind === "agent" && !agents.has(config.agentId))
      issues.push(`${node.label}: pick an agent from this workspace.`);
    if (config.kind === "task" && (await readTask(app, session, config.taskId)) === null)
      issues.push(`${node.label}: pick a task from this workspace.`);
    if (config.kind === "notify" && config.channel === "email") {
      if (deps.email === null)
        issues.push(`${node.label}: email is not configured on this server.`);
      if (config.to === null) issues.push(`${node.label}: add the recipient's email address.`);
    }
    if (node.step.kind === "data" && deps.data() === null)
      issues.push(`${node.label}: project data steps are not available on this server yet.`);
  }
  return issues;
}

function nextRunFor(trigger: TriggerConfig, enabled: boolean, now: Date): Date | null {
  if (!enabled || trigger.kind !== "schedule") return null;
  return nextScheduledTick(trigger.schedule, now);
}

async function writeFor(
  app: AppDatabase,
  session: GuestSession,
  draft: WorkflowDraft,
  secrets: SecretInput,
  previous: { secrets: Sealed; hints: SecretHints },
  deps: FlowDeps,
): Promise<WorkflowWrite> {
  const issues = await referenceProblems(app, session, draft.graph, deps);
  if (issues.length > 0) throw new WorkflowInputError(issues);
  const prepared = prepareSecrets(
    session.workspaceId,
    draft.graph,
    secrets,
    previous,
    deps.secrets(),
    draft.enabled,
  );
  const trigger = triggerOf(draft.graph).trigger;
  return {
    name: draft.name,
    graph: draft.graph,
    triggerKind: trigger.kind,
    trigger,
    secrets: prepared.secrets,
    secretHints: prepared.hints,
    enabled: draft.enabled,
    nextRunAt: nextRunFor(trigger, draft.enabled, deps.now()),
  };
}

async function scheduleFirstTick(workflow: Workflow, deps: FlowDeps): Promise<void> {
  if (workflow.nextRunAt === null) return;
  try {
    await deps.queue.enqueue(
      {
        kind: "tick",
        target: "workflow",
        id: workflow.id,
        dueAt: workflow.nextRunAt.toISOString(),
      },
      workflow.nextRunAt,
    );
  } catch (error) {
    console.error(
      "workflow tick enqueue failed",
      workflow.id,
      error instanceof Error ? error.name : "",
    );
  }
}

function required(row: AgentWorkflowRow): Workflow {
  const workflow = workflowOf(row);
  if (workflow === null) throw new Error("The stored workflow does not parse");
  return workflow;
}

export async function createWorkflow(
  app: AppDatabase,
  session: GuestSession,
  agentId: string,
  draft: WorkflowDraft,
  secrets: SecretInput,
  deps: FlowDeps,
): Promise<Workflow> {
  const write = await writeFor(app, session, draft, secrets, { secrets: {}, hints: {} }, deps);
  const workflow = required(
    await createAgentWorkflow(app.db, session, agentId, write, FLOW_LIMITS.workflowsPerAgent),
  );
  await scheduleFirstTick(workflow, deps);
  return workflow;
}

export async function updateWorkflow(
  app: AppDatabase,
  session: GuestSession,
  id: string,
  version: number,
  draft: WorkflowDraft,
  secrets: SecretInput,
  deps: FlowDeps,
): Promise<Workflow | null> {
  const current = await getAgentWorkflow(app.db, session, id);
  if (current === null) return null;
  const previous = {
    secrets: SealedSchema.catch({}).parse(current.secrets),
    hints: SecretHintsSchema.catch({}).parse(current.secretHints),
  };
  const write = await writeFor(app, session, draft, secrets, previous, deps);
  const row = await updateAgentWorkflow(app.db, session, id, version, write);
  if (row === null) return null;
  const workflow = required(row);
  await scheduleFirstTick(workflow, deps);
  return workflow;
}

export async function readWorkflowRow(
  app: AppDatabase,
  session: GuestSession,
  id: string,
): Promise<AgentWorkflowRow | null> {
  return getAgentWorkflow(app.db, session, id);
}

export async function readWorkflow(
  app: AppDatabase,
  session: GuestSession,
  id: string,
): Promise<Workflow | null> {
  const row = await getAgentWorkflow(app.db, session, id);
  return row === null ? null : workflowOf(row);
}

export async function listWorkflows(
  app: AppDatabase,
  session: GuestSession,
  filter: { agentId?: string; triggerKind?: TriggerConfig["kind"]; enabledOnly?: boolean } = {},
): Promise<Workflow[]> {
  const rows = await listAgentWorkflows(app.db, session, filter);
  return rows.flatMap((row) => {
    const workflow = workflowOf(row);
    return workflow === null ? [] : [workflow];
  });
}

export function archiveWorkflow(
  app: AppDatabase,
  session: GuestSession,
  id: string,
): Promise<boolean> {
  return archiveAgentWorkflow(app.db, session, id);
}

export function rotateEntryToken(
  app: AppDatabase,
  session: GuestSession,
  id: string,
): Promise<string | null> {
  return rotateWorkflowEntryToken(app.db, session, id);
}
