import { randomBytes } from "node:crypto";

import { and, desc, eq, inArray, isNull, lt, or, sql, type SQL } from "drizzle-orm";
import { z } from "zod";

import { withTenant, type Database, type TenantTx } from "../client";
import { hashApiToken } from "../connections";
import {
  agentTaskRuns,
  agentTasks,
  agentWorkflowEvents,
  agentWorkflowRuns,
  agentWorkflows,
  type AgentTaskRunStatus,
  type WorkflowRunStatus,
} from "../schema";

export const WORKFLOW_ENTRY_TOKEN_PREFIX = "dlgwf_";
export const WORKFLOW_ENTRY_LOOKUP_CHARS = 14;
const WORKFLOW_ENTRY_TOKEN_PATTERN = /^dlgwf_[A-Za-z0-9_-]{43}$/;

export interface FlowTenant {
  userId: string;
  workspaceId: string;
}

export type AgentTaskRow = typeof agentTasks.$inferSelect;
export type AgentTaskRunRow = typeof agentTaskRuns.$inferSelect;
export type AgentWorkflowRow = typeof agentWorkflows.$inferSelect;
export type AgentWorkflowRunRow = typeof agentWorkflowRuns.$inferSelect;
export type AgentWorkflowEventRow = typeof agentWorkflowEvents.$inferSelect;

export class FlowLimitError extends Error {
  override readonly name = "FlowLimitError";
  constructor(
    readonly what: "tasks" | "workflows",
    readonly limit: number,
  ) {
    super(`An agent can have at most ${String(limit)} ${what}`);
  }
}

export class FlowVersionConflictError extends Error {
  override readonly name = "FlowVersionConflictError";
  constructor(readonly currentVersion: number) {
    super(`The workflow is at version ${String(currentVersion)}`);
  }
}

function tenantOf(tenant: FlowTenant): FlowTenant {
  return { userId: z.uuid().parse(tenant.userId), workspaceId: z.uuid().parse(tenant.workspaceId) };
}

function lockKey(tx: TenantTx, key: string): Promise<unknown> {
  return tx.execute(sql`select pg_advisory_xact_lock(hashtext(${key}))`);
}

export interface AgentTaskWrite {
  title: string;
  spec: Record<string, unknown>;
  nextRunAt: Date | null;
}

export async function createAgentTask(
  db: Database,
  tenant: FlowTenant,
  agentId: string,
  write: AgentTaskWrite,
  limit: number,
): Promise<AgentTaskRow> {
  const scope = tenantOf(tenant);
  const agent = z.uuid().parse(agentId);
  return withTenant(db, scope.userId, async (tx) => {
    await lockKey(tx, `agent_tasks:${agent}`);
    const [count] = await tx
      .select({ count: sql<number>`count(*)::int` })
      .from(agentTasks)
      .where(and(eq(agentTasks.agentId, agent), eq(agentTasks.status, "active")));
    if ((count?.count ?? 0) >= limit) throw new FlowLimitError("tasks", limit);
    const [row] = await tx
      .insert(agentTasks)
      .values({ workspaceId: scope.workspaceId, agentId: agent, ...write })
      .returning();
    if (row === undefined) throw new Error("task insert returned no row");
    return row;
  });
}

export async function updateAgentTask(
  db: Database,
  tenant: FlowTenant,
  id: string,
  write: AgentTaskWrite,
): Promise<AgentTaskRow | null> {
  const scope = tenantOf(tenant);
  const [row] = await withTenant(db, scope.userId, (tx) =>
    tx
      .update(agentTasks)
      .set(write)
      .where(
        and(
          eq(agentTasks.id, z.uuid().parse(id)),
          eq(agentTasks.workspaceId, scope.workspaceId),
          eq(agentTasks.status, "active"),
        ),
      )
      .returning(),
  );
  return row ?? null;
}

export async function getAgentTask(
  db: Database,
  tenant: FlowTenant,
  id: string,
): Promise<AgentTaskRow | null> {
  const scope = tenantOf(tenant);
  const taskId = z.uuid().safeParse(id);
  if (!taskId.success) return null;
  const [row] = await withTenant(db, scope.userId, (tx) =>
    tx
      .select()
      .from(agentTasks)
      .where(
        and(
          eq(agentTasks.id, taskId.data),
          eq(agentTasks.workspaceId, scope.workspaceId),
          eq(agentTasks.status, "active"),
        ),
      ),
  );
  return row ?? null;
}

export async function listAgentTasks(
  db: Database,
  tenant: FlowTenant,
  agentId: string,
): Promise<AgentTaskRow[]> {
  const scope = tenantOf(tenant);
  return withTenant(db, scope.userId, (tx) =>
    tx
      .select()
      .from(agentTasks)
      .where(
        and(
          eq(agentTasks.agentId, z.uuid().parse(agentId)),
          eq(agentTasks.workspaceId, scope.workspaceId),
          eq(agentTasks.status, "active"),
        ),
      )
      .orderBy(desc(agentTasks.createdAt)),
  );
}

export async function archiveAgentTask(
  db: Database,
  tenant: FlowTenant,
  id: string,
): Promise<boolean> {
  const scope = tenantOf(tenant);
  const rows = await withTenant(db, scope.userId, (tx) =>
    tx
      .update(agentTasks)
      .set({ status: "archived", nextRunAt: null })
      .where(
        and(
          eq(agentTasks.id, z.uuid().parse(id)),
          eq(agentTasks.workspaceId, scope.workspaceId),
          eq(agentTasks.status, "active"),
        ),
      )
      .returning({ id: agentTasks.id }),
  );
  return rows.length > 0;
}

export async function claimTaskTick(
  db: Database,
  tenant: FlowTenant,
  id: string,
  dueAt: Date,
  next: Date | null,
): Promise<boolean> {
  const scope = tenantOf(tenant);
  const rows = await withTenant(db, scope.userId, (tx) =>
    tx
      .update(agentTasks)
      .set({ nextRunAt: next })
      .where(
        and(
          eq(agentTasks.id, z.uuid().parse(id)),
          eq(agentTasks.status, "active"),
          eq(agentTasks.nextRunAt, dueAt),
        ),
      )
      .returning({ id: agentTasks.id }),
  );
  return rows.length > 0;
}

export async function insertTaskRun(
  db: Database,
  tenant: FlowTenant,
  taskId: string,
  origin: "manual" | "schedule" | "workflow",
): Promise<AgentTaskRunRow> {
  const scope = tenantOf(tenant);
  const [row] = await withTenant(db, scope.userId, (tx) =>
    tx
      .insert(agentTaskRuns)
      .values({
        workspaceId: scope.workspaceId,
        taskId: z.uuid().parse(taskId),
        origin,
        status: "pending",
      })
      .returning(),
  );
  if (row === undefined) throw new Error("task run insert returned no row");
  return row;
}

export interface TaskRunPatch {
  status?: AgentTaskRunStatus;
  attempt?: number;
  runId?: string | null;
  output?: Record<string, unknown> | null;
  model?: string | null;
  error?: string | null;
  startedAt?: Date | null;
  finishedAt?: Date | null;
  durationMs?: number | null;
}

export async function updateTaskRun(
  db: Database,
  tenant: FlowTenant,
  id: string,
  patch: TaskRunPatch,
  onlyIf?: readonly AgentTaskRunStatus[],
): Promise<AgentTaskRunRow | null> {
  const scope = tenantOf(tenant);
  const conditions: SQL[] = [
    eq(agentTaskRuns.id, z.uuid().parse(id)),
    eq(agentTaskRuns.workspaceId, scope.workspaceId),
  ];
  if (onlyIf !== undefined) conditions.push(inArray(agentTaskRuns.status, [...onlyIf]));
  const [row] = await withTenant(db, scope.userId, (tx) =>
    tx
      .update(agentTaskRuns)
      .set(patch)
      .where(and(...conditions))
      .returning(),
  );
  return row ?? null;
}

export async function getTaskRun(
  db: Database,
  tenant: FlowTenant,
  id: string,
): Promise<AgentTaskRunRow | null> {
  const scope = tenantOf(tenant);
  const parsed = z.uuid().safeParse(id);
  if (!parsed.success) return null;
  const [row] = await withTenant(db, scope.userId, (tx) =>
    tx
      .select()
      .from(agentTaskRuns)
      .where(
        and(eq(agentTaskRuns.id, parsed.data), eq(agentTaskRuns.workspaceId, scope.workspaceId)),
      ),
  );
  return row ?? null;
}

export async function listTaskRuns(
  db: Database,
  tenant: FlowTenant,
  taskIds: readonly string[],
  limitPerTask: number,
): Promise<AgentTaskRunRow[]> {
  if (taskIds.length === 0) return [];
  const scope = tenantOf(tenant);
  const ids = taskIds.map((id) => z.uuid().parse(id));
  const rows = await withTenant(db, scope.userId, (tx) =>
    tx
      .select()
      .from(agentTaskRuns)
      .where(
        and(inArray(agentTaskRuns.taskId, ids), eq(agentTaskRuns.workspaceId, scope.workspaceId)),
      )
      .orderBy(desc(agentTaskRuns.createdAt))
      .limit(limitPerTask * ids.length),
  );
  const counts = new Map<string, number>();
  return rows.filter((row) => {
    const seen = counts.get(row.taskId) ?? 0;
    counts.set(row.taskId, seen + 1);
    return seen < limitPerTask;
  });
}

export interface WorkflowWrite {
  name: string;
  graph: Record<string, unknown>;
  triggerKind: string;
  trigger: Record<string, unknown>;
  secrets: Record<string, unknown>;
  secretHints: Record<string, unknown>;
  enabled: boolean;
  nextRunAt: Date | null;
}

export async function createAgentWorkflow(
  db: Database,
  tenant: FlowTenant,
  agentId: string,
  write: WorkflowWrite,
  limit: number,
): Promise<AgentWorkflowRow> {
  const scope = tenantOf(tenant);
  const agent = z.uuid().parse(agentId);
  return withTenant(db, scope.userId, async (tx) => {
    await lockKey(tx, `agent_workflows:${agent}`);
    const [count] = await tx
      .select({ count: sql<number>`count(*)::int` })
      .from(agentWorkflows)
      .where(and(eq(agentWorkflows.agentId, agent), eq(agentWorkflows.status, "active")));
    if ((count?.count ?? 0) >= limit) throw new FlowLimitError("workflows", limit);
    const [row] = await tx
      .insert(agentWorkflows)
      .values({ workspaceId: scope.workspaceId, agentId: agent, ...write })
      .returning();
    if (row === undefined) throw new Error("workflow insert returned no row");
    return row;
  });
}

export async function updateAgentWorkflow(
  db: Database,
  tenant: FlowTenant,
  id: string,
  expectedVersion: number,
  write: WorkflowWrite,
): Promise<AgentWorkflowRow | null> {
  const scope = tenantOf(tenant);
  const workflowId = z.uuid().parse(id);
  return withTenant(db, scope.userId, async (tx) => {
    const [row] = await tx
      .update(agentWorkflows)
      .set({ ...write, version: sql`${agentWorkflows.version} + 1` })
      .where(
        and(
          eq(agentWorkflows.id, workflowId),
          eq(agentWorkflows.workspaceId, scope.workspaceId),
          eq(agentWorkflows.status, "active"),
          eq(agentWorkflows.version, expectedVersion),
        ),
      )
      .returning();
    if (row !== undefined) return row;
    const [current] = await tx
      .select({ version: agentWorkflows.version })
      .from(agentWorkflows)
      .where(
        and(
          eq(agentWorkflows.id, workflowId),
          eq(agentWorkflows.workspaceId, scope.workspaceId),
          eq(agentWorkflows.status, "active"),
        ),
      );
    if (current === undefined) return null;
    throw new FlowVersionConflictError(current.version);
  });
}

export async function getAgentWorkflow(
  db: Database,
  tenant: FlowTenant,
  id: string,
): Promise<AgentWorkflowRow | null> {
  const scope = tenantOf(tenant);
  const parsed = z.uuid().safeParse(id);
  if (!parsed.success) return null;
  const [row] = await withTenant(db, scope.userId, (tx) =>
    tx
      .select()
      .from(agentWorkflows)
      .where(
        and(
          eq(agentWorkflows.id, parsed.data),
          eq(agentWorkflows.workspaceId, scope.workspaceId),
          eq(agentWorkflows.status, "active"),
        ),
      ),
  );
  return row ?? null;
}

export async function listAgentWorkflows(
  db: Database,
  tenant: FlowTenant,
  filter: { agentId?: string; triggerKind?: string; enabledOnly?: boolean } = {},
): Promise<AgentWorkflowRow[]> {
  const scope = tenantOf(tenant);
  const conditions: SQL[] = [
    eq(agentWorkflows.workspaceId, scope.workspaceId),
    eq(agentWorkflows.status, "active"),
  ];
  if (filter.agentId !== undefined)
    conditions.push(eq(agentWorkflows.agentId, z.uuid().parse(filter.agentId)));
  if (filter.triggerKind !== undefined)
    conditions.push(eq(agentWorkflows.triggerKind, filter.triggerKind));
  if (filter.enabledOnly === true) conditions.push(eq(agentWorkflows.enabled, true));
  return withTenant(db, scope.userId, (tx) =>
    tx
      .select()
      .from(agentWorkflows)
      .where(and(...conditions))
      .orderBy(desc(agentWorkflows.updatedAt)),
  );
}

export async function archiveAgentWorkflow(
  db: Database,
  tenant: FlowTenant,
  id: string,
): Promise<boolean> {
  const scope = tenantOf(tenant);
  const rows = await withTenant(db, scope.userId, (tx) =>
    tx
      .update(agentWorkflows)
      .set({
        status: "archived",
        enabled: false,
        nextRunAt: null,
        entryTokenPrefix: null,
        entryTokenSha256: null,
        secrets: {},
      })
      .where(
        and(
          eq(agentWorkflows.id, z.uuid().parse(id)),
          eq(agentWorkflows.workspaceId, scope.workspaceId),
          eq(agentWorkflows.status, "active"),
        ),
      )
      .returning({ id: agentWorkflows.id }),
  );
  return rows.length > 0;
}

export function isWellFormedWorkflowEntryToken(token: string): boolean {
  return WORKFLOW_ENTRY_TOKEN_PATTERN.test(token);
}

export async function rotateWorkflowEntryToken(
  db: Database,
  tenant: FlowTenant,
  id: string,
  random: (size: number) => Buffer = randomBytes,
): Promise<string | null> {
  const scope = tenantOf(tenant);
  const token = `${WORKFLOW_ENTRY_TOKEN_PREFIX}${random(32).toString("base64url")}`;
  if (!isWellFormedWorkflowEntryToken(token)) throw new Error("minted a malformed entry token");
  const rows = await withTenant(db, scope.userId, (tx) =>
    tx
      .update(agentWorkflows)
      .set({
        entryTokenPrefix: token.slice(0, WORKFLOW_ENTRY_LOOKUP_CHARS),
        entryTokenSha256: hashApiToken(token),
      })
      .where(
        and(
          eq(agentWorkflows.id, z.uuid().parse(id)),
          eq(agentWorkflows.workspaceId, scope.workspaceId),
          eq(agentWorkflows.status, "active"),
        ),
      )
      .returning({ id: agentWorkflows.id }),
  );
  return rows.length === 0 ? null : token;
}

export interface WorkflowEntryIdentity {
  workflowId: string;
  workspaceId: string;
  userId: string;
  triggerKind: string;
}

async function definerQuery<T extends z.ZodType>(
  db: Database,
  schema: T,
  query: SQL,
): Promise<z.output<T>[]> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`set local role delegate_app`);
    const result = await tx.execute(query);
    return z.object({ rows: z.array(schema) }).parse(result).rows;
  });
}

export async function resolveWorkflowEntry(
  db: Database,
  token: string,
): Promise<WorkflowEntryIdentity | null> {
  if (!isWellFormedWorkflowEntryToken(token)) return null;
  const [row] = await definerQuery(
    db,
    z.object({
      workflow_id: z.uuid(),
      workspace_id: z.uuid(),
      user_id: z.uuid(),
      trigger_kind: z.string(),
    }),
    sql`select workflow_id, workspace_id, user_id, trigger_kind
        from resolve_workflow_entry(${token.slice(0, WORKFLOW_ENTRY_LOOKUP_CHARS)}, ${hashApiToken(token)})`,
  );
  if (row === undefined) return null;
  return {
    workflowId: row.workflow_id,
    workspaceId: row.workspace_id,
    userId: row.user_id,
    triggerKind: row.trigger_kind,
  };
}

export type FlowOwnerKind = "task" | "workflow" | "workflow_run";

export async function agentFlowOwner(
  db: Database,
  kind: FlowOwnerKind,
  id: string,
): Promise<FlowTenant | null> {
  const parsed = z.uuid().safeParse(id);
  if (!parsed.success) return null;
  const [row] = await definerQuery(
    db,
    z.object({ workspace_id: z.uuid(), user_id: z.uuid() }),
    sql`select workspace_id, user_id from agent_flow_owner(${kind}, ${parsed.data}::uuid)`,
  );
  return row === undefined ? null : { workspaceId: row.workspace_id, userId: row.user_id };
}

const timestamp = z.union([z.date(), z.string()]).transform((value) => new Date(value));

export interface DueAgentFlow {
  kind: FlowOwnerKind;
  id: string;
  dueAt: Date;
}

export async function dueAgentFlows(db: Database, now: Date, limit = 50): Promise<DueAgentFlow[]> {
  const rows = await definerQuery(
    db,
    z.object({
      kind: z.enum(["task", "workflow", "workflow_run"]),
      id: z.uuid(),
      due_at: timestamp,
    }),
    sql`select kind, id, due_at from due_agent_flows(${now.toISOString()}::timestamptz, ${limit})`,
  );
  return rows.map((row) => ({ kind: row.kind, id: row.id, dueAt: row.due_at }));
}

export async function workflowsForDataChange(
  db: Database,
  projectId: string,
  table: string,
  op: string,
): Promise<{ workflowId: string; tenant: FlowTenant }[]> {
  const rows = await definerQuery(
    db,
    z.object({ workflow_id: z.uuid(), workspace_id: z.uuid(), user_id: z.uuid() }),
    sql`select workflow_id, workspace_id, user_id
        from workflows_for_data_change(${z.uuid().parse(projectId)}::uuid, ${table}, ${op})`,
  );
  return rows.map((row) => ({
    workflowId: row.workflow_id,
    tenant: { workspaceId: row.workspace_id, userId: row.user_id },
  }));
}

export async function claimWorkflowTick(
  db: Database,
  tenant: FlowTenant,
  id: string,
  dueAt: Date,
  next: Date | null,
): Promise<boolean> {
  const scope = tenantOf(tenant);
  const rows = await withTenant(db, scope.userId, (tx) =>
    tx
      .update(agentWorkflows)
      .set({ nextRunAt: next })
      .where(
        and(
          eq(agentWorkflows.id, z.uuid().parse(id)),
          eq(agentWorkflows.status, "active"),
          eq(agentWorkflows.nextRunAt, dueAt),
        ),
      )
      .returning({ id: agentWorkflows.id }),
  );
  return rows.length > 0;
}

export async function acquireWorkflowLease(
  db: Database,
  tenant: FlowTenant,
  workflowId: string,
  runId: string,
  now: Date,
  until: Date,
): Promise<boolean> {
  const scope = tenantOf(tenant);
  const run = z.uuid().parse(runId);
  const rows = await withTenant(db, scope.userId, (tx) =>
    tx
      .update(agentWorkflows)
      .set({ leaseRunId: run, leaseUntil: until })
      .where(
        and(
          eq(agentWorkflows.id, z.uuid().parse(workflowId)),
          eq(agentWorkflows.workspaceId, scope.workspaceId),
          or(
            isNull(agentWorkflows.leaseUntil),
            lt(agentWorkflows.leaseUntil, now),
            eq(agentWorkflows.leaseRunId, run),
          ),
        ),
      )
      .returning({ id: agentWorkflows.id }),
  );
  return rows.length > 0;
}

export async function releaseWorkflowLease(
  db: Database,
  tenant: FlowTenant,
  workflowId: string,
  runId: string,
): Promise<void> {
  const scope = tenantOf(tenant);
  await withTenant(db, scope.userId, (tx) =>
    tx
      .update(agentWorkflows)
      .set({ leaseRunId: null, leaseUntil: null })
      .where(
        and(
          eq(agentWorkflows.id, z.uuid().parse(workflowId)),
          eq(agentWorkflows.leaseRunId, z.uuid().parse(runId)),
        ),
      ),
  );
}

export interface WorkflowRunCreate {
  workflowId: string;
  triggerKind: string;
  triggerPayload: Record<string, unknown>;
  graph: Record<string, unknown>;
  graphVersion: number;
}

export type WorkflowRunCreated =
  { ok: true; run: AgentWorkflowRunRow } | { ok: false; reason: "per_minute" | "active" };

export async function createWorkflowRun(
  db: Database,
  tenant: FlowTenant,
  create: WorkflowRunCreate,
  caps: { perMinute: number; active: number },
): Promise<WorkflowRunCreated> {
  const scope = tenantOf(tenant);
  const workflowId = z.uuid().parse(create.workflowId);
  return withTenant(db, scope.userId, async (tx) => {
    await lockKey(tx, `agent_workflow_runs:${workflowId}`);
    const [stats] = await tx
      .select({
        recent: sql<number>`count(*) filter (where ${agentWorkflowRuns.createdAt} > now() - interval '1 minute')::int`,
        active: sql<number>`count(*) filter (where ${agentWorkflowRuns.status} in ('queued', 'running', 'waiting'))::int`,
      })
      .from(agentWorkflowRuns)
      .where(eq(agentWorkflowRuns.workflowId, workflowId));
    if ((stats?.recent ?? 0) >= caps.perMinute) return { ok: false, reason: "per_minute" };
    if ((stats?.active ?? 0) >= caps.active) return { ok: false, reason: "active" };
    const [row] = await tx
      .insert(agentWorkflowRuns)
      .values({ workspaceId: scope.workspaceId, ...create, workflowId, status: "queued" })
      .returning();
    if (row === undefined) throw new Error("workflow run insert returned no row");
    return { ok: true, run: row };
  });
}

export async function getWorkflowRun(
  db: Database,
  tenant: FlowTenant,
  id: string,
): Promise<AgentWorkflowRunRow | null> {
  const scope = tenantOf(tenant);
  const parsed = z.uuid().safeParse(id);
  if (!parsed.success) return null;
  const [row] = await withTenant(db, scope.userId, (tx) =>
    tx
      .select()
      .from(agentWorkflowRuns)
      .where(
        and(
          eq(agentWorkflowRuns.id, parsed.data),
          eq(agentWorkflowRuns.workspaceId, scope.workspaceId),
        ),
      ),
  );
  return row ?? null;
}

export interface WorkflowRunFilter {
  statuses?: readonly WorkflowRunStatus[];
  before?: { createdAt: Date; id: string };
}

export async function listWorkflowRuns(
  db: Database,
  tenant: FlowTenant,
  workflowId: string,
  limit: number,
  filter: WorkflowRunFilter = {},
): Promise<AgentWorkflowRunRow[]> {
  const scope = tenantOf(tenant);
  const conditions: SQL[] = [
    eq(agentWorkflowRuns.workflowId, z.uuid().parse(workflowId)),
    eq(agentWorkflowRuns.workspaceId, scope.workspaceId),
  ];
  if (filter.statuses !== undefined && filter.statuses.length > 0)
    conditions.push(inArray(agentWorkflowRuns.status, [...filter.statuses]));
  if (filter.before !== undefined)
    conditions.push(
      sql`(${agentWorkflowRuns.createdAt}, ${agentWorkflowRuns.id}) < (${filter.before.createdAt.toISOString()}::timestamptz, ${z.uuid().parse(filter.before.id)}::uuid)`,
    );
  return withTenant(db, scope.userId, (tx) =>
    tx
      .select()
      .from(agentWorkflowRuns)
      .where(and(...conditions))
      .orderBy(desc(agentWorkflowRuns.createdAt), desc(agentWorkflowRuns.id))
      .limit(limit),
  );
}

export interface WorkflowRunPatch {
  status?: WorkflowRunStatus;
  wakeAt?: Date | null;
  error?: string | null;
  startedAt?: Date | null;
  finishedAt?: Date | null;
}

export const ACTIVE_WORKFLOW_RUN_STATUSES = [
  "queued",
  "running",
  "waiting",
] as const satisfies readonly WorkflowRunStatus[];

export async function updateWorkflowRun(
  db: Database,
  tenant: FlowTenant,
  id: string,
  patch: WorkflowRunPatch,
  options: { from?: readonly WorkflowRunStatus[] } = {},
): Promise<boolean> {
  const scope = tenantOf(tenant);
  const conditions: SQL[] = [
    eq(agentWorkflowRuns.id, z.uuid().parse(id)),
    eq(agentWorkflowRuns.workspaceId, scope.workspaceId),
  ];
  if (options.from !== undefined)
    conditions.push(inArray(agentWorkflowRuns.status, [...options.from]));
  const rows = await withTenant(db, scope.userId, (tx) =>
    tx
      .update(agentWorkflowRuns)
      .set(patch)
      .where(and(...conditions))
      .returning({ id: agentWorkflowRuns.id }),
  );
  return rows.length > 0;
}

export interface WorkflowEventDraft {
  type: string;
  nodeId: string | null;
  payload: Record<string, unknown>;
}

export async function appendWorkflowEvents(
  db: Database,
  tenant: FlowTenant,
  runId: string,
  events: readonly WorkflowEventDraft[],
): Promise<AgentWorkflowEventRow[]> {
  if (events.length === 0) return [];
  const scope = tenantOf(tenant);
  const run = z.uuid().parse(runId);
  return withTenant(db, scope.userId, async (tx) => {
    await lockKey(tx, `agent_workflow_events:${run}`);
    const [last] = await tx
      .select({ seq: sql<number>`coalesce(max(${agentWorkflowEvents.seq}), 0)::int` })
      .from(agentWorkflowEvents)
      .where(eq(agentWorkflowEvents.runId, run));
    const base = last?.seq ?? 0;
    return tx
      .insert(agentWorkflowEvents)
      .values(
        events.map((event, index) => ({
          runId: run,
          seq: base + index + 1,
          workspaceId: scope.workspaceId,
          type: event.type,
          nodeId: event.nodeId,
          payload: event.payload,
        })),
      )
      .returning();
  });
}

export async function readWorkflowEvents(
  db: Database,
  tenant: FlowTenant,
  runId: string,
): Promise<AgentWorkflowEventRow[]> {
  const scope = tenantOf(tenant);
  return withTenant(db, scope.userId, (tx) =>
    tx
      .select()
      .from(agentWorkflowEvents)
      .where(
        and(
          eq(agentWorkflowEvents.runId, z.uuid().parse(runId)),
          eq(agentWorkflowEvents.workspaceId, scope.workspaceId),
        ),
      )
      .orderBy(agentWorkflowEvents.seq),
  );
}
