import { z } from "zod";

import { FLOW_LIMITS, FlowGraphSchema, type FlowGraph } from "@/lib/flows/graph";
import { TASK_LIMITS, TaskSpecSchema } from "@/lib/flows/task";

import type { AppDatabase } from "../db";
import type { GuestSession } from "../session";
import type { FlowDeps } from "./deps";
import { createTask, listTasks } from "./tasks";
import { createWorkflow, listWorkflows, WorkflowInputError } from "./workflows";

export const AgentFlowsBundleSchema = z.strictObject({
  version: z.literal(1),
  agentId: z.uuid(),
  tasks: z
    .array(z.strictObject({ id: z.uuid(), spec: TaskSpecSchema }))
    .max(TASK_LIMITS.tasksPerAgent),
  workflows: z
    .array(
      z.strictObject({
        name: z.string().trim().min(1).max(FLOW_LIMITS.nameChars),
        enabled: z.boolean(),
        graph: FlowGraphSchema,
      }),
    )
    .max(FLOW_LIMITS.workflowsPerAgent),
});
export type AgentFlowsBundle = z.infer<typeof AgentFlowsBundleSchema>;

export interface FlowsScope {
  app: AppDatabase;
  session: GuestSession;
}

export async function exportAgentFlows(
  agentId: string,
  scope: FlowsScope,
): Promise<AgentFlowsBundle> {
  const tasks = await listTasks(scope.app, scope.session, agentId);
  const workflows = await listWorkflows(scope.app, scope.session, { agentId });
  return AgentFlowsBundleSchema.parse({
    version: 1,
    agentId,
    tasks: tasks.map((task) => ({ id: task.id, spec: task.spec })),
    workflows: workflows.map((workflow) => ({
      name: workflow.name,
      enabled: workflow.enabled,
      graph: workflow.graph,
    })),
  });
}

const REFERENCE_KEYS = new Set(["agentId", "taskId"]);

function remap(value: unknown, ids: ReadonlyMap<string, string>, key?: string): unknown {
  if (Array.isArray(value)) return value.map((item) => remap(item, ids));
  if (typeof value === "object" && value !== null)
    return Object.fromEntries(
      Object.entries(value).map(([entryKey, entry]) => [entryKey, remap(entry, ids, entryKey)]),
    );
  if (typeof value === "string" && key !== undefined && REFERENCE_KEYS.has(key))
    return ids.get(value) ?? value;
  return value;
}

export interface ImportReport {
  tasks: number;
  workflows: number;
  skipped: { name: string; reason: string }[];
}

export async function importAgentFlows(
  agentId: string,
  data: unknown,
  scope: FlowsScope & { deps: FlowDeps },
): Promise<ImportReport> {
  const bundle = AgentFlowsBundleSchema.parse(data);
  const ids = new Map<string, string>([[bundle.agentId, agentId]]);
  const report: ImportReport = { tasks: 0, workflows: 0, skipped: [] };
  for (const task of bundle.tasks) {
    const created = await createTask(scope.app, scope.session, agentId, task.spec, scope.deps);
    ids.set(task.id, created.id);
    report.tasks += 1;
  }
  for (const workflow of bundle.workflows) {
    const graph: FlowGraph = FlowGraphSchema.parse(remap(workflow.graph, ids));
    try {
      await createWorkflow(
        scope.app,
        scope.session,
        agentId,
        { name: workflow.name, enabled: false, graph },
        {},
        scope.deps,
      );
      report.workflows += 1;
    } catch (error) {
      if (!(error instanceof WorkflowInputError)) throw error;
      report.skipped.push({ name: workflow.name, reason: error.issues.join(" ") });
    }
  }
  return report;
}
