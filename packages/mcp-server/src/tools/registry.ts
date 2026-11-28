import { type CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { MissionInputSchema, type RunView, StartAutopilotRequestSchema } from "@delegate/sdk";
import { z } from "zod";

import {
  type AgentToolSummary,
  BackendError,
  type DelegateBackend,
  type ServerOptions,
} from "../backend";
import { type DelegateTool, defineTool, errorResult, type Guarded, textResult } from "./define";
import { studioTools } from "./studio";

export const WAIT_DEFAULT_SECONDS = 25;
export const WAIT_MAX_SECONDS = 120;
export const WAIT_POLL_MS = 1_000;
export const AGENT_TOOL_PREFIX = "agent_";
const DELIVERABLE_MAX_CHARS = 60_000;
const AGENT_SLUG = /^[a-z0-9][a-z0-9-]{0,47}$/;

const RunIdShape = { runId: z.uuid().describe("The run id returned by start_mission") };

function cap(text: string): string {
  return text.length <= DELIVERABLE_MAX_CHARS
    ? text
    : `${text.slice(0, DELIVERABLE_MAX_CHARS)}\n… truncated; read the full deliverable with get_artifact or the resource.`;
}

const WAITING_STATUSES: ReadonlySet<string> = new Set([
  "awaiting_plan_approval",
  "awaiting_approval",
]);

function waitingChild(view: RunView) {
  return (view.children ?? []).find((child) => WAITING_STATUSES.has(child.status));
}

function nextActionFor(view: RunView): string | null {
  if (view.status === "awaiting_plan_approval")
    return "The plan is waiting for a decision: call approve_plan or reject_plan.";
  if (view.terminal) return null;
  const child = waitingChild(view);
  if (child !== undefined && child.runId !== null)
    return child.status === "awaiting_plan_approval"
      ? `Child run ${child.runId} (${child.label}) is waiting for its plan: call approve_plan or reject_plan with that runId.`
      : `Child run ${child.runId} (${child.label}) is waiting for an approval in the web UI; Autopilot continues after it.`;
  return "Still working: call wait_for_run.";
}

export function presentRun(view: RunView, webUrl: string, runUrl: (runId: string) => string) {
  const serialised = view.deliverable === null ? "" : JSON.stringify(view.deliverable.content);
  const deliverable =
    view.deliverable === null
      ? null
      : {
          artifactId: view.deliverable.artifactId,
          kind: view.deliverable.kind,
          title: view.deliverable.title,
          ...(serialised.length <= DELIVERABLE_MAX_CHARS
            ? { content: view.deliverable.content }
            : { contentPreview: cap(serialised) }),
        };
  return {
    runId: view.id,
    mission: view.mission,
    status: view.status,
    terminal: view.terminal,
    webUrl,
    nextAction: nextActionFor(view),
    pendingPlan: view.pendingPlan,
    pendingApprovals: view.pendingApprovals,
    steps: view.steps,
    totals: view.totals,
    artifacts: view.artifacts,
    summary: view.summary,
    error: view.error,
    deliverable,
    ...(view.children === undefined
      ? {}
      : {
          children: view.children.map((child) => ({
            ...child,
            webUrl: child.runId === null ? null : runUrl(child.runId),
          })),
        }),
    ...(view.autopilotParent === undefined || view.autopilotParent === null
      ? {}
      : {
          autopilotParent: {
            ...view.autopilotParent,
            webUrl: runUrl(view.autopilotParent.runId),
          },
        }),
  };
}

function needsAttention(view: RunView): boolean {
  return (
    view.terminal ||
    view.status === "awaiting_plan_approval" ||
    view.status === "awaiting_approval" ||
    waitingChild(view) !== undefined
  );
}

export const guarded: Guarded = async (action) => {
  try {
    return await action();
  } catch (error) {
    if (error instanceof BackendError) return errorResult(error.message);
    if (error instanceof Error && error.name === "DelegateApiError")
      return errorResult(error.message);
    throw error;
  }
};

export function agentToolName(slug: string): string {
  return `${AGENT_TOOL_PREFIX}${slug}`;
}

function agentTool(backend: DelegateBackend, agent: AgentToolSummary): DelegateTool {
  const run = (input: { message: string; contextId?: string | undefined }) => {
    if (backend.runAgent === undefined)
      throw new BackendError("Saved agents are not available on this server.");
    return backend.runAgent(agent.slug, {
      message: input.message,
      ...(input.contextId === undefined ? {} : { contextId: input.contextId }),
    });
  };
  return defineTool({
    name: agentToolName(agent.slug),
    title: `Ask the saved agent ${agent.slug}`,
    description: `${agent.description === "" ? `The saved agent ${agent.slug}.` : agent.description} Starts a run of the agent's saved definition; follow it with wait_for_run. Side effects wait for an approval in Delegate.`,
    shape: {
      message: z.string().trim().min(1).max(8_000).describe("The message for the agent"),
      contextId: z
        .string()
        .min(1)
        .max(64)
        .optional()
        .describe("Groups the runs of one conversation"),
    },
    handler: (input) =>
      guarded(async () => {
        const started = await run(input);
        return textResult({
          ...started,
          next: "Call wait_for_run with this runId; its deliverable is the agent's reply.",
        });
      }),
    startRun: run,
  });
}

export function agentTools(
  backend: DelegateBackend,
  agents: readonly AgentToolSummary[],
): DelegateTool[] {
  return agents
    .filter((agent) => AGENT_SLUG.test(agent.slug))
    .map((agent) => agentTool(backend, agent));
}

export async function listAgentSummaries(backend: DelegateBackend): Promise<AgentToolSummary[]> {
  if (backend.listAgents === undefined || backend.runAgent === undefined) return [];
  return backend.listAgents();
}

function coreTools(backend: DelegateBackend, options: ServerOptions): DelegateTool[] {
  const sleep =
    options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const now = options.now ?? Date.now;
  const missionIds = options.missions.map((mission) => mission.id);
  const present = (view: RunView, runId: string) =>
    presentRun(view, backend.runUrl(runId), (id) => backend.runUrl(id));
  const tools: DelegateTool[] = [
    defineTool({
      name: "start_mission",
      title: "Start a Delegate mission",
      description: `Start a mission run. Missions: ${options.missions.map((mission) => `${mission.id} (${mission.title})`).join(", ")}. Returns the run id and the web URL where the run streams live.`,
      shape: {
        missionId: z.string().describe(`One of: ${missionIds.join(", ")}`),
        input: MissionInputSchema.describe(
          "Mission input. url is the company website; build-agent also needs goal.",
        ),
      },
      handler: ({ missionId, input }) =>
        guarded(async () => {
          const started = await backend.startMission({ missionId, input });
          return textResult({
            ...started,
            next: "Call wait_for_run with this runId to follow progress.",
          });
        }),
      startRun: ({ missionId, input }) => backend.startMission({ missionId, input }),
    }),
    defineTool({
      name: "start_autopilot",
      title: "Start an Autopilot run",
      description:
        "Hand Delegate a goal and let it carry the work through: a goal brief first, then the top actions as child runs (Company X-ray, AI Automation Audit and Build it; or Repo X-ray and Ship-a-PR). Each child keeps its own approvals: plans follow the workspace auto-approve setting and side effects (pull requests, connector writes) always ask unless pre-approved. At most 4 children, no nested autopilots. get_run lists the children with their status.",
      shape: StartAutopilotRequestSchema.shape,
      handler: ({ goal, url }) =>
        guarded(async () => {
          const started = await backend.startAutopilot(
            url === undefined ? { goal } : { goal, url },
          );
          return textResult({
            ...started,
            next: "Call wait_for_run with this runId; it returns early when a child needs a decision.",
          });
        }),
      startRun: ({ goal, url }) =>
        backend.startAutopilot(url === undefined ? { goal } : { goal, url }),
    }),
    defineTool({
      name: "get_run",
      title: "Get a run",
      description: "Status, step summary and, when finished, the deliverable of a run.",
      shape: RunIdShape,
      annotations: { readOnlyHint: true },
      handler: ({ runId }) =>
        guarded(async () => {
          const view = await backend.getRun(runId);
          if (view === null) return errorResult("No run with that id is visible to this token.");
          return textResult(present(view, runId));
        }),
    }),
    defineTool({
      name: "wait_for_run",
      title: "Wait for a run",
      description: `Long-poll a run until it finishes, needs a plan decision, or the timeout passes (default ${WAIT_DEFAULT_SECONDS} s, at most ${WAIT_MAX_SECONDS} s). Call again if it is still running.`,
      shape: {
        ...RunIdShape,
        timeoutSeconds: z.number().int().min(1).max(WAIT_MAX_SECONDS).optional(),
      },
      annotations: { readOnlyHint: true },
      handler: ({ runId, timeoutSeconds }) =>
        guarded(async () => {
          const deadline = now() + (timeoutSeconds ?? WAIT_DEFAULT_SECONDS) * 1000;
          for (;;) {
            const view = await backend.getRun(runId);
            if (view === null) return errorResult("No run with that id is visible to this token.");
            if (needsAttention(view) || now() + WAIT_POLL_MS > deadline)
              return textResult({ ...present(view, runId), waited: true });
            await sleep(WAIT_POLL_MS);
          }
        }),
    }),
    defineTool({
      name: "approve_plan",
      title: "Approve a plan",
      description: "Approve the plan a run is waiting on, so it starts working.",
      shape: RunIdShape,
      annotations: { destructiveHint: false, idempotentHint: false },
      handler: ({ runId }) =>
        guarded(async () => textResult(await backend.decidePlan(runId, { decision: "approved" }))),
    }),
    defineTool({
      name: "reject_plan",
      title: "Reject a plan",
      description: "Reject the plan a run is waiting on; the run stops.",
      shape: { ...RunIdShape, reason: z.string().trim().min(1).max(500).optional() },
      annotations: { destructiveHint: true },
      handler: ({ runId, reason }) =>
        guarded(async () =>
          textResult(
            await backend.decidePlan(
              runId,
              reason === undefined ? { decision: "rejected" } : { decision: "rejected", reason },
            ),
          ),
        ),
    }),
    defineTool({
      name: "list_runs",
      title: "List runs",
      description: "Most recent runs in this workspace.",
      shape: { limit: z.number().int().min(1).max(50).optional() },
      annotations: { readOnlyHint: true },
      handler: ({ limit }) =>
        guarded(async () => {
          const runs = await backend.listRuns(limit ?? 20);
          return textResult(runs.map((run) => ({ ...run, webUrl: backend.runUrl(run.id) })));
        }),
    }),
    defineTool({
      name: "get_artifact",
      title: "Get an artifact",
      description:
        "Read one artifact of a run (deliverables, source snapshots, connector outputs).",
      shape: { ...RunIdShape, artifactId: z.string().min(1).max(200) },
      annotations: { readOnlyHint: true },
      handler: ({ runId, artifactId }) =>
        guarded(async (): Promise<CallToolResult> => {
          const artifact = await backend.getArtifact(runId, artifactId);
          if (artifact === null) return errorResult("No artifact with that id on this run.");
          return { content: [{ type: "text", text: cap(JSON.stringify(artifact, null, 2)) }] };
        }),
    }),
  ];
  const cancel = backend.cancelRun?.bind(backend);
  if (cancel !== undefined)
    tools.push(
      defineTool({
        name: "cancel_run",
        title: "Cancel a run",
        description:
          "Cancel a run that has not finished. Work already done stays in its event log; a run that already finished is left as it is.",
        shape: RunIdShape,
        annotations: { destructiveHint: true, idempotentHint: true },
        handler: ({ runId }) =>
          guarded(async () => {
            const view = await cancel(runId);
            if (view === null) return errorResult("No run with that id is visible to this token.");
            return textResult(present(view, runId));
          }),
      }),
    );
  return tools;
}

export function delegateTools(
  backend: DelegateBackend,
  options: ServerOptions,
  agents: readonly AgentToolSummary[] = [],
): DelegateTool[] {
  const omitted = new Set(options.omitTools ?? []);
  return [
    ...coreTools(backend, options),
    ...(backend.studio === undefined ? [] : studioTools(backend.studio, guarded)),
    ...agentTools(backend, agents),
  ].filter((tool) => !omitted.has(tool.name));
}
