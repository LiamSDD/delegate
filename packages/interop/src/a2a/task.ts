import {
  type A2aArtifact,
  type A2aPart,
  type A2aTask,
  type A2aTaskStatus,
  LEGACY_TASK_STATES,
  type MessageInput,
  type TaskState,
  TERMINAL_TASK_STATES,
} from "./schemas";

export interface A2aRunLike {
  id: string;
  status: string;
  error: { code: string; message: string } | null;
  summary: string | null;
  createdAt: string;
  finishedAt: string | null;
  deliverable?: { artifactId: string; title: string; content: unknown } | null;
}

export interface TaskOptions {
  contextId?: string;
  webUrl?: string;
  now?: () => Date;
}

const CANCELLED = "cancelled";
const STATUS_MESSAGE_MAX_CHARS = 1_000;

export function taskStateOf(run: Pick<A2aRunLike, "status" | "error">): TaskState {
  if (run.status === "failed")
    return run.error?.code === CANCELLED ? "TASK_STATE_CANCELED" : "TASK_STATE_FAILED";
  if (run.status === "completed") return "TASK_STATE_COMPLETED";
  if (run.status === "awaiting_plan_approval" || run.status === "awaiting_approval")
    return "TASK_STATE_INPUT_REQUIRED";
  return "TASK_STATE_WORKING";
}

export function isTerminalState(state: TaskState): boolean {
  return TERMINAL_TASK_STATES.includes(state);
}

export function partsOf(content: unknown): A2aPart[] {
  if (typeof content === "string") return [{ text: content }];
  return [{ data: content ?? null, mediaType: "application/json" }];
}

function statusText(run: A2aRunLike, state: TaskState, webUrl: string | undefined): string | null {
  const where = webUrl === undefined ? "on its run page" : `at ${webUrl}`;
  if (run.status === "awaiting_plan_approval")
    return `The plan is waiting for a decision ${where}.`;
  if (run.status === "awaiting_approval")
    return `A side effect is waiting for a person's approval ${where}.`;
  if (state === "TASK_STATE_FAILED" || state === "TASK_STATE_CANCELED")
    return run.error?.message ?? null;
  return run.summary;
}

export function taskFromRun(run: A2aRunLike, options: TaskOptions = {}): A2aTask {
  const state = taskStateOf(run);
  const contextId = options.contextId ?? run.id;
  const text = statusText(run, state, options.webUrl);
  const status: A2aTaskStatus = {
    state,
    ...(text === null || text === ""
      ? {}
      : {
          message: {
            messageId: `${run.id}:${state}`,
            role: "ROLE_AGENT" as const,
            parts: [{ text: text.slice(0, STATUS_MESSAGE_MAX_CHARS) }],
            taskId: run.id,
            contextId,
          },
        }),
    timestamp: run.finishedAt ?? (options.now?.() ?? new Date()).toISOString(),
  };
  const deliverable = run.deliverable ?? null;
  const artifacts: A2aArtifact[] =
    state === "TASK_STATE_COMPLETED" && deliverable !== null
      ? [
          {
            artifactId: deliverable.artifactId,
            name: deliverable.title,
            parts: partsOf(deliverable.content),
          },
        ]
      : [];
  return {
    id: run.id,
    contextId,
    status,
    ...(artifacts.length === 0 ? {} : { artifacts }),
    ...(options.webUrl === undefined ? {} : { metadata: { webUrl: options.webUrl } }),
  };
}

export interface MessageContent {
  text: string;
  data: Record<string, unknown> | null;
}

export function messageContent(message: MessageInput): MessageContent {
  const texts: string[] = [];
  let data: Record<string, unknown> | null = null;
  for (const part of message.parts) {
    if (typeof part.text === "string") texts.push(part.text);
    else if (
      data === null &&
      typeof part.data === "object" &&
      part.data !== null &&
      !Array.isArray(part.data)
    )
      data = part.data as Record<string, unknown>;
  }
  return { text: texts.join("\n").trim(), data };
}

export function isUserRole(role: string): boolean {
  return role === "ROLE_USER" || role === "user";
}

export type StreamResponse =
  | { task: A2aTask }
  | { statusUpdate: { taskId: string; contextId: string; status: A2aTaskStatus } }
  | {
      artifactUpdate: {
        taskId: string;
        contextId: string;
        artifact: A2aArtifact;
        lastChunk: boolean;
      };
    };

export function statusUpdateOf(task: A2aTask): StreamResponse {
  return { statusUpdate: { taskId: task.id, contextId: task.contextId, status: task.status } };
}

export function artifactUpdatesOf(task: A2aTask): StreamResponse[] {
  return (task.artifacts ?? []).map((artifact) => ({
    artifactUpdate: { taskId: task.id, contextId: task.contextId, artifact, lastChunk: true },
  }));
}

function legacyPart(part: A2aPart): Record<string, unknown> {
  return "text" in part ? { kind: "text", text: part.text } : { kind: "data", data: part.data };
}

function legacyStatus(status: A2aTaskStatus): Record<string, unknown> {
  return {
    state: LEGACY_TASK_STATES[status.state],
    ...(status.message === undefined
      ? {}
      : {
          message: {
            kind: "message",
            messageId: status.message.messageId,
            role: "agent",
            parts: status.message.parts.map(legacyPart),
            taskId: status.message.taskId,
            contextId: status.message.contextId,
          },
        }),
    timestamp: status.timestamp,
  };
}

function legacyArtifact(artifact: A2aArtifact): Record<string, unknown> {
  return {
    artifactId: artifact.artifactId,
    ...(artifact.name === undefined ? {} : { name: artifact.name }),
    parts: artifact.parts.map(legacyPart),
  };
}

export function toLegacyTask(task: A2aTask): Record<string, unknown> {
  return {
    kind: "task",
    id: task.id,
    contextId: task.contextId,
    status: legacyStatus(task.status),
    ...(task.artifacts === undefined ? {} : { artifacts: task.artifacts.map(legacyArtifact) }),
    ...(task.metadata === undefined ? {} : { metadata: task.metadata }),
  };
}

export function toLegacyEvent(event: StreamResponse): Record<string, unknown> {
  if ("task" in event) return toLegacyTask(event.task);
  if ("statusUpdate" in event)
    return {
      kind: "status-update",
      taskId: event.statusUpdate.taskId,
      contextId: event.statusUpdate.contextId,
      status: legacyStatus(event.statusUpdate.status),
      final: isTerminalState(event.statusUpdate.status.state),
    };
  return {
    kind: "artifact-update",
    taskId: event.artifactUpdate.taskId,
    contextId: event.artifactUpdate.contextId,
    artifact: legacyArtifact(event.artifactUpdate.artifact),
    lastChunk: event.artifactUpdate.lastChunk,
  };
}
