import { z } from "zod";

import { EXPRESSION_MAX_CHARS, expressionProblem } from "./expression";
import { FlowScheduleSchema } from "./schedule";

export const FLOW_LIMITS = {
  nameChars: 80,
  nodes: 40,
  edges: 80,
  templateChars: 8000,
  runSteps: 60,
  loopItems: 25,
  retries: 3,
  waitSeconds: 7 * 24 * 60 * 60,
  formFields: 12,
  headers: 12,
  transformFields: 20,
  workflowsPerAgent: 20,
} as const;

export const NODE_ID_PATTERN = /^[a-z][a-z0-9_]{0,31}$/;
const NodeIdSchema = z.string().regex(NODE_ID_PATTERN, "Use lowercase letters, digits and _.");
const template = z.string().max(FLOW_LIMITS.templateChars);
const FIELD_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,39}$/;
const HEADER_NAME = /^[A-Za-z0-9-]{1,64}$/;
const DATA_TABLE = /^[a-z_][a-z0-9_]{0,62}$/;

export const MESSAGE_SOURCES = ["chat", "embed", "api", "webhook", "a2a"] as const;
export const DELEGATE_EVENTS = ["agent.run.finished", "task.done"] as const;
export const DATA_OPS = ["insert", "update", "delete"] as const;

export const FormFieldSchema = z.strictObject({
  name: z.string().regex(FIELD_NAME, "Use letters, digits and _."),
  label: z.string().trim().min(1).max(80),
  type: z.enum(["text", "email", "textarea", "number"]),
  required: z.boolean(),
});
export type FormField = z.infer<typeof FormFieldSchema>;

export const WEBHOOK_VERIFY_SCHEMES = ["none", "standard", "github", "stripe"] as const;
export type WebhookVerifyScheme = (typeof WEBHOOK_VERIFY_SCHEMES)[number];

export const WEBHOOK_VERIFY_LABELS: Record<WebhookVerifyScheme, string> = {
  none: "No signature check (the secret address is the only key)",
  standard: "Standard Webhooks (webhook-signature)",
  github: "GitHub (X-Hub-Signature-256)",
  stripe: "Stripe (Stripe-Signature)",
};

export const TriggerConfigSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("manual") }),
  z.strictObject({ kind: z.literal("schedule"), schedule: FlowScheduleSchema }),
  z.strictObject({
    kind: z.literal("webhook"),
    verify: z.enum(WEBHOOK_VERIFY_SCHEMES).optional(),
  }),
  z.strictObject({
    kind: z.literal("form"),
    title: z.string().trim().min(1).max(120),
    intro: z.string().max(600),
    fields: z
      .array(FormFieldSchema)
      .min(1)
      .max(FLOW_LIMITS.formFields)
      .refine(
        (fields) => new Set(fields.map((field) => field.name)).size === fields.length,
        "Give each field its own name.",
      ),
  }),
  z.strictObject({
    kind: z.literal("message"),
    sources: z.array(z.enum(MESSAGE_SOURCES)).min(1),
  }),
  z.strictObject({
    kind: z.literal("event"),
    event: z.enum(DELEGATE_EVENTS),
    agentId: z.uuid().nullable(),
    taskId: z.uuid().nullable(),
    status: z.enum(["any", "succeeded", "failed"]),
  }),
  z.strictObject({
    kind: z.literal("data"),
    projectId: z.uuid(),
    table: z.string().regex(DATA_TABLE, "Use the table's name."),
    ops: z.array(z.enum(DATA_OPS)).min(1),
  }),
]);
export type TriggerConfig = z.infer<typeof TriggerConfigSchema>;
export type TriggerKind = TriggerConfig["kind"];

export const HttpMethodSchema = z.enum(["GET", "POST", "PUT", "PATCH", "DELETE"]);

const HeaderSchema = z.strictObject({
  name: z.string().regex(HEADER_NAME, "Use a header name such as Content-Type."),
  value: z.string().max(2000),
});

export const AgentStepSchema = z.strictObject({
  kind: z.literal("agent"),
  agentId: z.uuid(),
  message: template.min(1),
});
export const TaskStepSchema = z.strictObject({ kind: z.literal("task"), taskId: z.uuid() });
export const HttpStepSchema = z.strictObject({
  kind: z.literal("http"),
  method: HttpMethodSchema,
  url: z.string().trim().min(1).max(2048),
  headers: z.array(HeaderSchema).max(FLOW_LIMITS.headers),
  secretHeaders: z.array(z.string().regex(HEADER_NAME)).max(FLOW_LIMITS.headers),
  body: template,
  capture: z.enum(["json", "text"]),
});
export const NotifyStepSchema = z.strictObject({
  kind: z.literal("notify"),
  channel: z.enum(["slack", "discord", "webhook", "email"]),
  text: template.min(1),
  to: z.email().max(254).nullable(),
});
export const TransformStepSchema = z.strictObject({
  kind: z.literal("transform"),
  fields: z
    .array(
      z.strictObject({
        name: z.string().regex(FIELD_NAME, "Use letters, digits and _."),
        value: template,
      }),
    )
    .min(1)
    .max(FLOW_LIMITS.transformFields),
});
export const WaitStepSchema = z.strictObject({
  kind: z.literal("wait"),
  seconds: z.int().min(1).max(FLOW_LIMITS.waitSeconds),
});
export const ConditionStepSchema = z.strictObject({
  kind: z.literal("condition"),
  expression: z
    .string()
    .trim()
    .min(1)
    .max(EXPRESSION_MAX_CHARS)
    .superRefine((value, context) => {
      const problem = expressionProblem(value);
      if (problem !== null) context.addIssue({ code: "custom", message: problem });
    }),
});
export const DataStepSchema = z.strictObject({
  kind: z.literal("data"),
  projectId: z.uuid(),
  table: z.string().regex(DATA_TABLE),
  action: z.enum(["query", "insert", "update", "delete"]),
  payload: template,
});

export const LoopBodySchema = z.discriminatedUnion("kind", [
  AgentStepSchema,
  TaskStepSchema,
  HttpStepSchema,
  NotifyStepSchema,
  TransformStepSchema,
]);
export type LoopBody = z.infer<typeof LoopBodySchema>;

export const LoopStepSchema = z.strictObject({
  kind: z.literal("loop"),
  items: template.min(1),
  max: z.int().min(1).max(FLOW_LIMITS.loopItems),
  body: LoopBodySchema,
});

export const StepConfigSchema = z.discriminatedUnion("kind", [
  AgentStepSchema,
  TaskStepSchema,
  HttpStepSchema,
  NotifyStepSchema,
  ConditionStepSchema,
  LoopStepSchema,
  TransformStepSchema,
  WaitStepSchema,
  DataStepSchema,
]);
export type StepConfig = z.infer<typeof StepConfigSchema>;
export type StepKind = StepConfig["kind"];

const PositionSchema = z.strictObject({
  x: z.number().min(-100_000).max(100_000),
  y: z.number().min(-100_000).max(100_000),
});

export const TriggerNodeSchema = z.strictObject({
  id: NodeIdSchema,
  kind: z.literal("trigger"),
  label: z.string().trim().min(1).max(80),
  position: PositionSchema,
  trigger: TriggerConfigSchema,
});

export const StepNodeSchema = z.strictObject({
  id: NodeIdSchema,
  kind: z.literal("step"),
  label: z.string().trim().min(1).max(80),
  position: PositionSchema,
  step: StepConfigSchema,
  retries: z.int().min(0).max(FLOW_LIMITS.retries),
});

export const FlowNodeSchema = z.discriminatedUnion("kind", [TriggerNodeSchema, StepNodeSchema]);
export type FlowNode = z.infer<typeof FlowNodeSchema>;
export type TriggerNode = z.infer<typeof TriggerNodeSchema>;
export type StepNode = z.infer<typeof StepNodeSchema>;

export const EDGE_PORTS = ["next", "true", "false", "error"] as const;
export type EdgePort = (typeof EDGE_PORTS)[number];

export const FlowEdgeSchema = z.strictObject({
  id: z.string().min(1).max(80),
  source: NodeIdSchema,
  target: NodeIdSchema,
  port: z.enum(EDGE_PORTS),
});
export type FlowEdge = z.infer<typeof FlowEdgeSchema>;

export function portsFor(node: FlowNode): readonly EdgePort[] {
  if (node.kind === "trigger") return ["next"];
  if (node.step.kind === "condition") return ["true", "false", "error"];
  return ["next", "error"];
}

function graphProblems(nodes: readonly FlowNode[], edges: readonly FlowEdge[]): string[] {
  const problems: string[] = [];
  const byId = new Map<string, FlowNode>();
  for (const node of nodes) {
    if (byId.has(node.id)) problems.push(`Two nodes use the id ${node.id}.`);
    byId.set(node.id, node);
  }
  const triggers = nodes.filter((node) => node.kind === "trigger");
  if (triggers.length !== 1) problems.push("A workflow has exactly one trigger.");
  const seen = new Set<string>();
  for (const edge of edges) {
    const source = byId.get(edge.source);
    const target = byId.get(edge.target);
    if (source === undefined || target === undefined) {
      problems.push(`The connection ${edge.id} points at a node that does not exist.`);
      continue;
    }
    if (target.kind === "trigger") problems.push("Nothing can connect into the trigger.");
    if (edge.source === edge.target) problems.push(`${source.label} cannot connect to itself.`);
    if (!portsFor(source).includes(edge.port))
      problems.push(`${source.label} has no "${edge.port}" output.`);
    const key = `${edge.source}:${edge.port}:${edge.target}`;
    if (seen.has(key)) problems.push(`${source.label} is connected to ${target.label} twice.`);
    seen.add(key);
  }
  if (problems.length > 0) return problems;
  const outgoing = new Map<string, string[]>();
  for (const edge of edges)
    outgoing.set(edge.source, [...(outgoing.get(edge.source) ?? []), edge.target]);
  const state = new Map<string, "visiting" | "done">();
  const visit = (id: string): boolean => {
    const mark = state.get(id);
    if (mark === "visiting") return false;
    if (mark === "done") return true;
    state.set(id, "visiting");
    for (const next of outgoing.get(id) ?? []) if (!visit(next)) return false;
    state.set(id, "done");
    return true;
  };
  const root = triggers[0];
  if (root !== undefined && !visit(root.id))
    problems.push("Connections cannot loop back; use a Loop step.");
  for (const node of nodes)
    if (!state.has(node.id)) problems.push(`${node.label} is not connected to the trigger.`);
  return problems;
}

export const FlowGraphSchema = z
  .strictObject({
    nodes: z.array(FlowNodeSchema).min(1).max(FLOW_LIMITS.nodes),
    edges: z.array(FlowEdgeSchema).max(FLOW_LIMITS.edges),
  })
  .superRefine((graph, context) => {
    for (const message of graphProblems(graph.nodes, graph.edges))
      context.addIssue({ code: "custom", path: ["edges"], message });
  });
export type FlowGraph = z.infer<typeof FlowGraphSchema>;

export function triggerOf(graph: FlowGraph): TriggerNode {
  const trigger = graph.nodes.find((node): node is TriggerNode => node.kind === "trigger");
  if (trigger === undefined) throw new Error("The workflow has no trigger");
  return trigger;
}

export function nodeById(graph: FlowGraph, id: string): FlowNode | undefined {
  return graph.nodes.find((node) => node.id === id);
}

export function successors(graph: FlowGraph, nodeId: string, port: EdgePort): string[] {
  return graph.edges
    .filter((edge) => edge.source === nodeId && edge.port === port)
    .map((edge) => edge.target);
}

export const WorkflowDraftSchema = z.strictObject({
  name: z.string().trim().min(1).max(FLOW_LIMITS.nameChars),
  enabled: z.boolean(),
  graph: FlowGraphSchema,
});
export type WorkflowDraft = z.infer<typeof WorkflowDraftSchema>;

export const SecretInputSchema = z.record(
  NodeIdSchema,
  z.strictObject({
    url: z.string().trim().min(1).max(2048).optional(),
    headers: z.record(z.string().regex(HEADER_NAME), z.string().min(1).max(4000)).optional(),
    signingSecret: z.string().trim().min(8).max(500).optional(),
  }),
);
export type SecretInput = z.infer<typeof SecretInputSchema>;

export const SecretHintsSchema = z.record(
  z.string(),
  z.strictObject({
    url: z.string().max(120).optional(),
    headers: z.array(z.string()).optional(),
    signingSecret: z.string().max(40).optional(),
  }),
);
export type SecretHints = z.infer<typeof SecretHintsSchema>;

export const STEP_LABELS: Record<StepKind, string> = {
  agent: "Call an agent",
  task: "Run a task",
  http: "HTTP request",
  notify: "Send a notification",
  condition: "Condition",
  loop: "Loop over items",
  transform: "Set data",
  wait: "Wait",
  data: "Project data",
};

export const TRIGGER_LABELS: Record<TriggerKind, string> = {
  manual: "Manual run",
  schedule: "Schedule",
  webhook: "Webhook",
  form: "Form submission",
  message: "Incoming message",
  event: "Delegate event",
  data: "Database change",
};
