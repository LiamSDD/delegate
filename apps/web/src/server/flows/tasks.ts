import {
  type AgentTaskRow,
  type AgentTaskRunRow,
  archiveAgentTask,
  createAgentTask,
  getAgentTask,
  getTaskRun,
  insertTaskRun,
  listAgentTasks,
  listTaskRuns,
  updateAgentTask,
  updateTaskRun,
} from "@delegate/db/agent-flows";

import { nextScheduledTick } from "@/lib/flows/schedule";
import {
  parseStructuredOutput,
  TASK_LIMITS,
  type TaskOutputValue,
  type TaskRunOrigin,
  type TaskRunStatus,
  taskMessage,
  type TaskSpec,
  TaskSpecSchema,
} from "@/lib/flows/task";

import type { AppDatabase } from "../db";
import type { GuestSession } from "../session";
import { awaitAgentOutcome, readAgentOutcome, startFlowAgentRun } from "./agent-run";
import type { FlowDeps } from "./deps";

export interface AgentTask {
  id: string;
  agentId: string;
  spec: TaskSpec;
  nextRunAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface TaskRun {
  id: string;
  taskId: string;
  status: TaskRunStatus;
  origin: TaskRunOrigin;
  attempt: number;
  runId: string | null;
  output: TaskOutputValue | null;
  model: string | null;
  error: string | null;
  startedAt: Date | null;
  finishedAt: Date | null;
  durationMs: number | null;
  createdAt: Date;
}

const MAX_ERROR_CHARS = 600;

function taskOf(row: AgentTaskRow): AgentTask | null {
  const spec = TaskSpecSchema.safeParse(row.spec);
  if (!spec.success) return null;
  return {
    id: row.id,
    agentId: row.agentId,
    spec: spec.data,
    nextRunAt: row.nextRunAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function outputOf(value: unknown): TaskOutputValue | null {
  if (typeof value !== "object" || value === null) return null;
  const record = value as { text?: unknown; data?: unknown };
  if (typeof record.text !== "string") return null;
  const data =
    typeof record.data === "object" && record.data !== null && !Array.isArray(record.data)
      ? (record.data as Record<string, unknown>)
      : null;
  return { text: record.text, data };
}

export function taskRunOf(row: AgentTaskRunRow): TaskRun {
  return {
    id: row.id,
    taskId: row.taskId,
    status: row.status,
    origin: row.origin,
    attempt: row.attempt,
    runId: row.runId,
    output: outputOf(row.output),
    model: row.model,
    error: row.error,
    startedAt: row.startedAt,
    finishedAt: row.finishedAt,
    durationMs: row.durationMs,
    createdAt: row.createdAt,
  };
}

function clip(text: string): string {
  return text.length > MAX_ERROR_CHARS ? `${text.slice(0, MAX_ERROR_CHARS - 1)}…` : text;
}

function nextRunFor(spec: TaskSpec, now: Date): Date | null {
  return spec.schedule === null ? null : nextScheduledTick(spec.schedule, now);
}

export async function createTask(
  app: AppDatabase,
  session: GuestSession,
  agentId: string,
  spec: TaskSpec,
  deps: FlowDeps,
): Promise<AgentTask> {
  const nextRunAt = nextRunFor(spec, deps.now());
  const row = await createAgentTask(
    app.db,
    session,
    agentId,
    { title: spec.title, spec, nextRunAt },
    TASK_LIMITS.tasksPerAgent,
  );
  const task = taskOf(row);
  if (task === null) throw new Error("The stored task does not parse");
  if (nextRunAt !== null) await scheduleTaskTick(task.id, nextRunAt, deps);
  return task;
}

export async function updateTask(
  app: AppDatabase,
  session: GuestSession,
  id: string,
  spec: TaskSpec,
  deps: FlowDeps,
): Promise<AgentTask | null> {
  const nextRunAt = nextRunFor(spec, deps.now());
  const row = await updateAgentTask(app.db, session, id, { title: spec.title, spec, nextRunAt });
  const task = row === null ? null : taskOf(row);
  if (task !== null && nextRunAt !== null) await scheduleTaskTick(task.id, nextRunAt, deps);
  return task;
}

export async function readTask(
  app: AppDatabase,
  session: GuestSession,
  id: string,
): Promise<AgentTask | null> {
  const row = await getAgentTask(app.db, session, id);
  return row === null ? null : taskOf(row);
}

export async function listTasks(
  app: AppDatabase,
  session: GuestSession,
  agentId: string,
): Promise<AgentTask[]> {
  const rows = await listAgentTasks(app.db, session, agentId);
  return rows.flatMap((row) => {
    const task = taskOf(row);
    return task === null ? [] : [task];
  });
}

export function archiveTask(app: AppDatabase, session: GuestSession, id: string): Promise<boolean> {
  return archiveAgentTask(app.db, session, id);
}

export async function scheduleTaskTick(id: string, dueAt: Date, deps: FlowDeps): Promise<void> {
  try {
    await deps.queue.enqueue(
      { kind: "tick", target: "task", id, dueAt: dueAt.toISOString() },
      dueAt,
    );
  } catch (error) {
    console.error("task tick enqueue failed", id, error instanceof Error ? error.name : "");
  }
}

async function startAttempt(
  app: AppDatabase,
  session: GuestSession,
  task: AgentTask,
  run: AgentTaskRunRow,
  deps: FlowDeps,
  attempt: number,
  repair?: string,
): Promise<AgentTaskRunRow> {
  const started = await startFlowAgentRun(
    app,
    session,
    task.agentId,
    taskMessage(task.spec, repair),
    deps.api,
    run.origin === "workflow" ? "workflow" : "task",
    {
      contextId: `task-run-${run.id}`,
      replyFormat: task.spec.outputSchema === null ? "text" : "json",
    },
  );
  const now = deps.now();
  if (!started.ok) {
    const failed = await updateTaskRun(app.db, session, run.id, {
      status: "failed",
      attempt,
      error: clip(started.error),
      startedAt: run.startedAt ?? now,
      finishedAt: now,
      durationMs: 0,
    });
    return failed ?? run;
  }
  const running = await updateTaskRun(app.db, session, run.id, {
    status: "running",
    attempt,
    runId: started.runId,
    startedAt: run.startedAt ?? now,
  });
  return running ?? run;
}

export async function runTask(
  app: AppDatabase,
  session: GuestSession,
  task: AgentTask,
  origin: TaskRunOrigin,
  deps: FlowDeps,
): Promise<TaskRun> {
  const pending = await insertTaskRun(app.db, session, task.id, origin);
  const started = await startAttempt(app, session, task, pending, deps, 1);
  if (started.status === "running") {
    deps.api.schedule(async () => {
      try {
        await settleTaskRun(app, session, started.id, deps);
      } catch (error) {
        console.error("task settle failed", started.id, error instanceof Error ? error.name : "");
      }
    });
  } else {
    await announceTaskDone(app, session, task, taskRunOf(started), deps);
  }
  return taskRunOf(started);
}

async function announceTaskDone(
  app: AppDatabase,
  session: GuestSession,
  task: AgentTask,
  run: TaskRun,
  deps: FlowDeps,
): Promise<void> {
  if (run.origin === "workflow") return;
  try {
    const { fireTaskDoneWorkflows } = await import("./triggers");
    await fireTaskDoneWorkflows(app, session, task, run, deps);
  } catch (error) {
    console.error("task event workflows failed", error instanceof Error ? error.name : "");
  }
}

export async function settleTaskRun(
  app: AppDatabase,
  session: GuestSession,
  taskRunId: string,
  deps: FlowDeps,
  waitMs: number = deps.sliceMs,
): Promise<TaskRun | null> {
  const until = deps.now().getTime() + waitMs;
  for (;;) {
    const row = await getTaskRun(app.db, session, taskRunId);
    if (row === null) return null;
    if (row.status !== "running" || row.runId === null) return taskRunOf(row);
    const outcome = await awaitAgentOutcome(app, session, row.runId, {
      until,
      pollMs: deps.pollMs,
      now: deps.now,
      sleep: deps.sleep,
    });
    if (outcome.status === "pending") return taskRunOf(row);
    const task = await readTask(app, session, row.taskId);
    const finishedAt = deps.now();
    const durationMs =
      row.startedAt === null ? outcome.durationMs : finishedAt.getTime() - row.startedAt.getTime();
    if (outcome.status === "failed") {
      const failed = await updateTaskRun(
        app.db,
        session,
        row.id,
        {
          status: "failed",
          error: clip(outcome.error),
          model: outcome.model,
          finishedAt,
          durationMs,
        },
        ["running"],
      );
      if (failed !== null && task !== null)
        await announceTaskDone(app, session, task, taskRunOf(failed), deps);
      return failed === null ? null : taskRunOf(failed);
    }
    const schema = task?.spec.outputSchema ?? null;
    const structured = schema === null ? null : parseStructuredOutput(outcome.text, schema);
    if (structured !== null && !structured.ok && row.attempt === 1 && task !== null) {
      const retried = await startAttempt(app, session, task, row, deps, 2, structured.problem);
      if (retried.status === "running") continue;
      return taskRunOf(retried);
    }
    const output: TaskOutputValue = {
      text: outcome.text,
      data: structured?.ok === true ? structured.data : null,
    };
    const done = await updateTaskRun(
      app.db,
      session,
      row.id,
      structured !== null && !structured.ok
        ? {
            status: "failed",
            output,
            error: clip(`The reply did not match the output schema: ${structured.problem}`),
            model: outcome.model,
            finishedAt,
            durationMs,
          }
        : { status: "done", output, model: outcome.model, finishedAt, durationMs },
      ["running"],
    );
    if (done !== null && task !== null)
      await announceTaskDone(app, session, task, taskRunOf(done), deps);
    return done === null ? null : taskRunOf(done);
  }
}

export async function taskHistory(
  app: AppDatabase,
  session: GuestSession,
  taskIds: readonly string[],
  limitPerTask: number,
  deps: FlowDeps,
): Promise<TaskRun[]> {
  const rows = await listTaskRuns(app.db, session, taskIds, limitPerTask);
  const runs: TaskRun[] = [];
  for (const row of rows) {
    if (row.status === "running" && row.runId !== null) {
      const outcome = await readAgentOutcome(app, session, row.runId);
      if (outcome.status !== "pending") {
        const settled = await settleTaskRun(app, session, row.id, deps, 0);
        if (settled !== null) {
          runs.push(settled);
          continue;
        }
      }
    }
    runs.push(taskRunOf(row));
  }
  return runs;
}
