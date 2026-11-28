import { type RunView } from "@delegate/sdk";
import { z } from "zod";

import { BackendError, type DelegateBackend } from "./backend";
import {
  callModernTool,
  MCP_2026_ERRORS,
  type ModernMethod,
  type ModernRequest,
  rpcError,
  rpcResult,
} from "./stateless-2026";
import { presentRun } from "./tools/registry";

export const MCP_TASKS_EXTENSION = "io.modelcontextprotocol/tasks" as const;
export const TASK_TTL_MS = 90 * 24 * 60 * 60 * 1000;
export const TASK_POLL_MS = { working: 2_000, waiting: 5_000 } as const;
export const RUN_FAILED_CODE = 4_000;

export const MCP_TASK_STATUSES = [
  "working",
  "input_required",
  "completed",
  "failed",
  "cancelled",
] as const;
export type McpTaskStatus = (typeof MCP_TASK_STATUSES)[number];

export interface McpTask {
  taskId: string;
  status: McpTaskStatus;
  statusMessage?: string;
  createdAt: string;
  lastUpdatedAt: string;
  ttlMs: number | null;
  pollIntervalMs?: number;
}

const PLAN_DECISION = "plan-decision";
const OPEN_RUN = "open-run";

function statusOf(run: RunView): McpTaskStatus {
  if (run.status === "failed") return run.error?.code === "cancelled" ? "cancelled" : "failed";
  if (run.status === "completed") return "completed";
  if (run.status === "awaiting_plan_approval" || run.status === "awaiting_approval")
    return "input_required";
  return "working";
}

function messageOf(run: RunView, status: McpTaskStatus): string | undefined {
  if (run.status === "awaiting_plan_approval")
    return "The plan is waiting for a decision: answer the plan-decision request, call approve_plan, or decide it on the run page.";
  if (run.status === "awaiting_approval")
    return "A side effect is waiting for a human approval on the run page.";
  if (status === "failed" || status === "cancelled") return run.error?.message;
  return run.summary ?? undefined;
}

export function taskFromRun(run: RunView): McpTask {
  const status = statusOf(run);
  const message = messageOf(run, status);
  const terminal = status === "completed" || status === "failed" || status === "cancelled";
  return {
    taskId: run.id,
    status,
    ...(message === undefined ? {} : { statusMessage: message.slice(0, 500) }),
    createdAt: run.createdAt,
    lastUpdatedAt: run.finishedAt ?? run.createdAt,
    ttlMs: TASK_TTL_MS,
    ...(terminal
      ? {}
      : { pollIntervalMs: status === "working" ? TASK_POLL_MS.working : TASK_POLL_MS.waiting }),
  };
}

const CapabilitiesSchema = z.object({
  extensions: z.record(z.string(), z.unknown()).optional(),
  elicitation: z.object({ form: z.object({}).optional(), url: z.object({}).optional() }).optional(),
});

function capabilities(request: ModernRequest) {
  const parsed = CapabilitiesSchema.safeParse(request.capabilities);
  return parsed.success ? parsed.data : {};
}

export function wantsTasks(request: ModernRequest): boolean {
  return capabilities(request).extensions?.[MCP_TASKS_EXTENSION] !== undefined;
}

function inputRequests(run: RunView, webUrl: string, request: ModernRequest) {
  const elicitation = capabilities(request).elicitation;
  if (elicitation?.url !== undefined)
    return {
      [OPEN_RUN]: {
        method: "elicitation/create",
        params: { mode: "url", url: webUrl, message: messageOf(run, "input_required") ?? "" },
      },
    };
  if (run.status !== "awaiting_plan_approval" || elicitation === undefined) return {};
  return {
    [PLAN_DECISION]: {
      method: "elicitation/create",
      params: {
        mode: "form",
        message: `Run ${run.id} proposes ${String(run.pendingPlan?.length ?? 0)} steps. Approve the plan to start the work, or reject it.`,
        requestedSchema: {
          type: "object",
          properties: {
            decision: { type: "string", title: "Decision", enum: ["approve", "reject"] },
            reason: { type: "string", title: "Reason (when rejecting)", maxLength: 500 },
          },
          required: ["decision"],
        },
      },
    },
  };
}

export function detailedTask(run: RunView, backend: DelegateBackend, request: ModernRequest) {
  const task = taskFromRun(run);
  const webUrl = backend.runUrl(run.id);
  if (task.status === "completed")
    return {
      ...task,
      result: {
        content: [
          {
            type: "text",
            text: JSON.stringify(
              presentRun(run, webUrl, (id) => backend.runUrl(id)),
              null,
              2,
            ),
          },
        ],
        isError: false,
      },
    };
  if (task.status === "failed")
    return {
      ...task,
      error: {
        code: RUN_FAILED_CODE,
        message: run.error?.message ?? "The run failed.",
        data: { runId: run.id, code: run.error?.code ?? "failed", webUrl },
      },
    };
  if (task.status === "input_required")
    return { ...task, inputRequests: inputRequests(run, webUrl, request) };
  return task;
}

const TaskIdSchema = z.object({ taskId: z.uuid() });

function notFound(request: ModernRequest): Response {
  return rpcError(200, request.id, MCP_2026_ERRORS.invalidParams, "Task not found for this token.");
}

async function visibleRun(request: ModernRequest, backend: DelegateBackend) {
  const parsed = TaskIdSchema.safeParse(request.params);
  if (!parsed.success) return null;
  return backend.getRun(parsed.data.taskId);
}

const UpdateSchema = z.object({
  taskId: z.uuid(),
  inputResponses: z.record(
    z.string(),
    z.object({
      action: z.enum(["accept", "decline", "cancel"]),
      content: z.record(z.string(), z.unknown()).optional(),
    }),
  ),
});

const DecisionSchema = z.object({
  decision: z.enum(["approve", "reject"]),
  reason: z.string().trim().min(1).max(500).optional(),
});

export const TASK_METHODS: Readonly<Record<string, ModernMethod>> = {
  "tools/call": async (request, { backend, tools }) => {
    if (!wantsTasks(request)) return null;
    const found = callModernTool(request, await tools());
    if (found instanceof Response || found.tool.startRun === undefined) return null;
    let started: { runId: string };
    try {
      started = await found.tool.startRun(found.input);
    } catch (error) {
      if (
        error instanceof BackendError ||
        (error instanceof Error && error.name === "DelegateApiError")
      )
        return rpcResult(request.id, {
          content: [{ type: "text", text: error.message }],
          isError: true,
        });
      throw error;
    }
    const run = await backend.getRun(started.runId);
    const now = new Date().toISOString();
    const task: McpTask =
      run === null
        ? {
            taskId: started.runId,
            status: "working",
            createdAt: now,
            lastUpdatedAt: now,
            ttlMs: TASK_TTL_MS,
            pollIntervalMs: TASK_POLL_MS.working,
          }
        : taskFromRun(run);
    return rpcResult(request.id, { ...task, resultType: "task" });
  },
  "tasks/get": async (request, { backend }) => {
    const run = await visibleRun(request, backend);
    if (run === null) return notFound(request);
    return rpcResult(request.id, detailedTask(run, backend, request));
  },
  "tasks/cancel": async (request, { backend }) => {
    const run = await visibleRun(request, backend);
    if (run === null) return notFound(request);
    if (backend.cancelRun === undefined)
      return rpcError(
        404,
        request.id,
        MCP_2026_ERRORS.methodNotFound,
        "Method not found: tasks/cancel",
      );
    let after: RunView | null;
    try {
      after = await backend.cancelRun(run.id);
    } catch (error) {
      if (!(error instanceof BackendError)) throw error;
      after = await backend.getRun(run.id);
    }
    if (after === null) return notFound(request);
    return rpcResult(request.id, detailedTask(after, backend, request));
  },
  "tasks/update": async (request, { backend }) => {
    const parsed = UpdateSchema.safeParse(request.params);
    if (!parsed.success) return notFound(request);
    const run = await backend.getRun(parsed.data.taskId);
    if (run === null) return notFound(request);
    const answer = parsed.data.inputResponses[PLAN_DECISION];
    const decision = DecisionSchema.safeParse(answer?.content);
    if (answer?.action === "accept" && decision.success && run.status === "awaiting_plan_approval")
      await backend.decidePlan(
        run.id,
        decision.data.decision === "approve"
          ? { decision: "approved" }
          : decision.data.reason === undefined
            ? { decision: "rejected" }
            : { decision: "rejected", reason: decision.data.reason },
      );
    return rpcResult(request.id, {});
  },
};
