import { type AgentSpec, AgentSpecSchema } from "@delegate/runtime";

export const BUILDER_COPY = {
  schedule:
    "Runs once a day at the time you choose. Delegate queues each run for that minute; if the queue is unavailable, the run starts at the next daily sweep instead.",
  noConnector: "Add a connector first",
  noConnectorDetail:
    "Connector tools come from the MCP servers this workspace connected. Add one, then pick the tools this agent may call.",
  writeTool: "asks before it runs",
  denyMode: "Never: tools that change things are not offered to the agent at all.",
  askMode: "Ask me: every change and every started run waits for a human approval.",
  saveFirst: "Save the agent to try it. The test chat always runs the saved version.",
  webhook:
    "Other systems start this agent with a POST and its own trigger token. Create the token after saving; it is shown once.",
  a2a: "Other agents reach it over the A2A protocol with an API token of this workspace, on deployments where A2A is switched on. Off: its agent card and A2A address answer 404.",
  triggersOff:
    "Schedule and webhook triggers are saved with the agent but do not start runs on this deployment yet.",
  invalid: "Fix these fields to save:",
} as const;

export type FieldErrors = Record<string, string>;

export type SpecCheck = { ok: true; spec: AgentSpec } | { ok: false; errors: FieldErrors };

export function checkSpec(draft: AgentSpec): SpecCheck {
  const result = AgentSpecSchema.safeParse(draft);
  if (result.success) return { ok: true, spec: result.data };
  const errors: FieldErrors = {};
  for (const issue of result.error.issues) {
    const key = issue.path.map(String).join(".") || "spec";
    errors[key] ??= issue.message;
  }
  return { ok: false, errors };
}

export function errorFor(errors: FieldErrors, path: string): string | undefined {
  return errors[path];
}

export function errorsUnder(errors: FieldErrors, prefix: string): string[] {
  return Object.entries(errors)
    .filter(([key]) => key === prefix || key.startsWith(`${prefix}.`))
    .map(([, message]) => message);
}

export function blankSpec(): AgentSpec {
  return {
    name: "",
    slug: "",
    description: "",
    instructions: "",
    roles: { main: "worker" },
    tools: [],
    knowledge: [],
    triggers: [{ kind: "manual" }],
    evals: [],
    approvals: { sideEffects: "ask" },
    model: { kind: "free" },
    version: 2,
  };
}

export function browserTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone;
  } catch {
    return "UTC";
  }
}
