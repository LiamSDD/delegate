import {
  boolean,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";

import { customAgents } from "./agents";
import { admins, currentUserId, definerPolicies, operators, readers, tenantPolicies } from "./rls";
import { runs } from "./runs";
import { users, workspaces } from "./tenancy";

export const AGENT_TASK_RUN_STATUSES = ["pending", "running", "done", "failed"] as const;
export type AgentTaskRunStatus = (typeof AGENT_TASK_RUN_STATUSES)[number];
export const WORKFLOW_RUN_STATUSES = [
  "queued",
  "running",
  "waiting",
  "succeeded",
  "failed",
  "cancelled",
] as const;
export type WorkflowRunStatus = (typeof WORKFLOW_RUN_STATUSES)[number];

export const agentTasks = pgTable(
  "agent_tasks",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    agentId: uuid("agent_id")
      .notNull()
      .references(() => customAgents.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    spec: jsonb("spec").$type<Record<string, unknown>>().notNull(),
    status: text("status").$type<"active" | "archived">().notNull().default("active"),
    nextRunAt: timestamp("next_run_at", { withTimezone: true }),
    createdBy: uuid("created_by")
      .default(currentUserId)
      .references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique("agent_tasks_id_workspace_unique").on(t.id, t.workspaceId),
    index("agent_tasks_agent_idx").on(t.agentId, t.createdAt),
    ...tenantPolicies("agent_tasks", t.workspaceId, {
      select: readers,
      insert: operators,
      update: operators,
      delete: admins,
    }),
    ...definerPolicies("agent_tasks", ["select"]),
  ],
).enableRLS();

export const agentTaskRuns = pgTable(
  "agent_task_runs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id").notNull(),
    taskId: uuid("task_id").notNull(),
    status: text("status").$type<AgentTaskRunStatus>().notNull().default("pending"),
    origin: text("origin").$type<"manual" | "schedule" | "workflow">().notNull(),
    attempt: integer("attempt").notNull().default(1),
    runId: uuid("run_id").references(() => runs.id, { onDelete: "set null" }),
    output: jsonb("output").$type<Record<string, unknown>>(),
    model: text("model"),
    error: text("error"),
    startedAt: timestamp("started_at", { withTimezone: true }),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    durationMs: integer("duration_ms"),
    createdBy: uuid("created_by")
      .default(currentUserId)
      .references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      name: "agent_task_runs_task_fk",
      columns: [t.taskId, t.workspaceId],
      foreignColumns: [agentTasks.id, agentTasks.workspaceId],
    }).onDelete("cascade"),
    index("agent_task_runs_task_idx").on(t.taskId, t.createdAt),
    ...tenantPolicies("agent_task_runs", t.workspaceId, {
      select: readers,
      insert: operators,
      update: operators,
    }),
  ],
).enableRLS();

export const agentWorkflows = pgTable(
  "agent_workflows",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    agentId: uuid("agent_id")
      .notNull()
      .references(() => customAgents.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    graph: jsonb("graph").$type<Record<string, unknown>>().notNull(),
    triggerKind: text("trigger_kind").notNull(),
    trigger: jsonb("trigger").$type<Record<string, unknown>>().notNull(),
    secrets: jsonb("secrets").$type<Record<string, unknown>>().notNull().default({}),
    secretHints: jsonb("secret_hints").$type<Record<string, unknown>>().notNull().default({}),
    enabled: boolean("enabled").notNull().default(true),
    status: text("status").$type<"active" | "archived">().notNull().default("active"),
    version: integer("version").notNull().default(1),
    entryTokenPrefix: text("entry_token_prefix"),
    entryTokenSha256: text("entry_token_sha256"),
    nextRunAt: timestamp("next_run_at", { withTimezone: true }),
    leaseRunId: uuid("lease_run_id"),
    leaseUntil: timestamp("lease_until", { withTimezone: true }),
    createdBy: uuid("created_by")
      .default(currentUserId)
      .references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique("agent_workflows_id_workspace_unique").on(t.id, t.workspaceId),
    index("agent_workflows_agent_idx").on(t.agentId, t.createdAt),
    index("agent_workflows_workspace_idx").on(t.workspaceId, t.updatedAt),
    ...tenantPolicies("agent_workflows", t.workspaceId, {
      select: readers,
      insert: operators,
      update: operators,
      delete: admins,
    }),
    ...definerPolicies("agent_workflows", ["select"]),
  ],
).enableRLS();

export const agentWorkflowRuns = pgTable(
  "agent_workflow_runs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id").notNull(),
    workflowId: uuid("workflow_id").notNull(),
    status: text("status").$type<WorkflowRunStatus>().notNull().default("queued"),
    triggerKind: text("trigger_kind").notNull(),
    triggerPayload: jsonb("trigger_payload").$type<Record<string, unknown>>().notNull(),
    graph: jsonb("graph").$type<Record<string, unknown>>().notNull(),
    graphVersion: integer("graph_version").notNull(),
    wakeAt: timestamp("wake_at", { withTimezone: true }),
    error: text("error"),
    createdBy: uuid("created_by")
      .default(currentUserId)
      .references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    startedAt: timestamp("started_at", { withTimezone: true }),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique("agent_workflow_runs_id_workspace_unique").on(t.id, t.workspaceId),
    foreignKey({
      name: "agent_workflow_runs_workflow_fk",
      columns: [t.workflowId, t.workspaceId],
      foreignColumns: [agentWorkflows.id, agentWorkflows.workspaceId],
    }).onDelete("cascade"),
    index("agent_workflow_runs_workflow_idx").on(t.workflowId, t.createdAt),
    ...tenantPolicies("agent_workflow_runs", t.workspaceId, {
      select: readers,
      insert: operators,
      update: operators,
    }),
    ...definerPolicies("agent_workflow_runs", ["select"]),
  ],
).enableRLS();

export const agentWorkflowEvents = pgTable(
  "agent_workflow_events",
  {
    runId: uuid("run_id").notNull(),
    seq: integer("seq").notNull(),
    workspaceId: uuid("workspace_id").notNull(),
    type: text("type").notNull(),
    nodeId: text("node_id"),
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ name: "agent_workflow_events_pk", columns: [t.runId, t.seq] }),
    foreignKey({
      name: "agent_workflow_events_run_fk",
      columns: [t.runId, t.workspaceId],
      foreignColumns: [agentWorkflowRuns.id, agentWorkflowRuns.workspaceId],
    }).onDelete("cascade"),
    ...tenantPolicies("agent_workflow_events", t.workspaceId, {
      select: readers,
      insert: operators,
    }),
  ],
).enableRLS();
