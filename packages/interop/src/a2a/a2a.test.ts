import { describe, expect, it } from "vitest";

import {
  A2A_ERRORS,
  A2A_METHOD_ALIASES,
  agentCardFor,
  AgentCardSchema,
  isRpcError,
  messageContent,
  MessageInputSchema,
  parseA2aRequest,
  platformCard,
  resolveA2aVersion,
  taskFromRun,
  TaskSchema,
  toLegacyEvent,
  toLegacyTask,
  statusUpdateOf,
} from "./index";

const ORIGIN = "https://delegate.example";
const MISSIONS = [
  { id: "company-xray", title: "Company X-ray", description: "Maps a company from its site." },
  { id: "custom-goal", title: "Custom goal", description: "Works on any goal." },
  { id: "autopilot", title: "Autopilot", description: "Carries a goal through." },
];

const RUN = {
  id: "7d1d4f3e-2b8e-4c41-9e0f-3c2b1a0d9e8f",
  status: "running",
  error: null,
  summary: null,
  createdAt: "2026-11-28T10:00:00.000Z",
  finishedAt: null,
  deliverable: null,
};

describe("agent cards", () => {
  it("the platform card parses against AgentCardSchema and lists one skill per runnable mission", () => {
    const card = AgentCardSchema.parse(platformCard(MISSIONS, ORIGIN, { pushNotifications: true }));
    expect(card.skills.map((skill) => skill.id)).toEqual(MISSIONS.map((mission) => mission.id));
    expect(card.supportedInterfaces).toEqual([
      {
        url: `${ORIGIN}/a2a/missions/autopilot`,
        protocolBinding: "JSONRPC",
        protocolVersion: "1.0",
      },
    ]);
    expect(card.capabilities).toEqual({
      streaming: true,
      pushNotifications: true,
      extendedAgentCard: false,
    });
    expect(card.securitySchemes?.bearer?.httpAuthSecurityScheme.scheme).toBe("Bearer");
    expect(card.defaultInputModes).toContain("text/plain");
    for (const skill of card.skills)
      expect(skill.description).toContain(`${ORIGIN}/a2a/missions/${skill.id}`);
  });

  it("gives a saved agent its own card and endpoint", () => {
    const card = AgentCardSchema.parse(
      agentCardFor(
        {
          id: "0d5f3a52-58c1-4a09-9a53-6b1f6c0c8d11",
          slug: "support-triage",
          description: "",
          spec: { name: "Support triage", description: "Sorts tickets.", version: 3 },
        },
        ORIGIN,
        { pushNotifications: false },
      ),
    );
    expect(card.name).toBe("Support triage");
    expect(card.description).toBe("Sorts tickets.");
    expect(card.version).toBe("3");
    expect(card.supportedInterfaces[0]?.url).toBe(
      `${ORIGIN}/a2a/0d5f3a52-58c1-4a09-9a53-6b1f6c0c8d11`,
    );
    expect(card.skills).toEqual([
      expect.objectContaining({ id: "support-triage", name: "Support triage" }),
    ]);
    expect(card.capabilities.pushNotifications).toBe(false);
  });
});

describe("JSON-RPC", () => {
  it("accepts 0.3 method aliases", () => {
    expect(A2A_METHOD_ALIASES).toMatchObject({
      "message/send": "SendMessage",
      "message/stream": "SendStreamingMessage",
      "tasks/get": "GetTask",
      "tasks/cancel": "CancelTask",
      "tasks/resubscribe": "SubscribeToTask",
      "tasks/pushNotificationConfig/set": "CreateTaskPushNotificationConfig",
    });
    const legacy = parseA2aRequest({ jsonrpc: "2.0", id: 1, method: "message/send", params: {} });
    const modern = parseA2aRequest({ jsonrpc: "2.0", id: 2, method: "SendMessage", params: {} });
    expect(legacy).toMatchObject({ method: "SendMessage", legacyName: true, id: 1 });
    expect(modern).toMatchObject({ method: "SendMessage", legacyName: false, id: 2 });
    const unknown = parseA2aRequest({ jsonrpc: "2.0", id: 3, method: "tasks/explode" });
    expect(isRpcError(unknown) && unknown.error.code).toBe(A2A_ERRORS.methodNotFound);
    const batch = parseA2aRequest([{ jsonrpc: "2.0", id: 4, method: "GetTask" }]);
    expect(isRpcError(batch) && batch.error.code).toBe(A2A_ERRORS.invalidRequest);
  });

  it("reads the A2A-Version header: 1.0 and 0.3 are served, an empty one means 0.3 names", () => {
    expect(resolveA2aVersion("1.0", false)).toBe("1.0");
    expect(resolveA2aVersion("1", true)).toBe("1.0");
    expect(resolveA2aVersion("0.3", false)).toBe("0.3");
    expect(resolveA2aVersion(null, true)).toBe("0.3");
    expect(resolveA2aVersion(null, false)).toBe("1.0");
    const unsupported = resolveA2aVersion("2.0", false);
    expect(isRpcError(unsupported) && unsupported.error).toMatchObject({
      code: A2A_ERRORS.versionNotSupported,
      data: { supported: ["1.0", "0.3"] },
    });
  });
});

describe("tasks", () => {
  it("maps run states the way MCP Tasks do", () => {
    const states = [
      ["planning", null, "TASK_STATE_WORKING"],
      ["running", null, "TASK_STATE_WORKING"],
      ["awaiting_plan_approval", null, "TASK_STATE_INPUT_REQUIRED"],
      ["awaiting_approval", null, "TASK_STATE_INPUT_REQUIRED"],
      ["completed", null, "TASK_STATE_COMPLETED"],
      ["failed", { code: "model_error", message: "boom" }, "TASK_STATE_FAILED"],
      ["failed", { code: "cancelled", message: "Cancelled." }, "TASK_STATE_CANCELED"],
    ] as const;
    for (const [status, error, state] of states)
      expect(taskFromRun({ ...RUN, status, error }).status.state, status).toBe(state);
  });

  it("uses the run id as task id and the given contextId, and carries the deliverable", () => {
    const task = TaskSchema.parse(
      taskFromRun(
        {
          ...RUN,
          status: "completed",
          summary: "Mapped the company.",
          finishedAt: "2026-11-28T10:03:00.000Z",
          deliverable: { artifactId: "brief", title: "Brief", content: { headline: "Acme" } },
        },
        { contextId: "thread-1", webUrl: `${ORIGIN}/runs/${RUN.id}` },
      ),
    );
    expect(task).toMatchObject({
      id: RUN.id,
      contextId: "thread-1",
      status: { state: "TASK_STATE_COMPLETED", timestamp: "2026-11-28T10:03:00.000Z" },
      artifacts: [{ artifactId: "brief", name: "Brief", parts: [{ data: { headline: "Acme" } }] }],
      metadata: { webUrl: `${ORIGIN}/runs/${RUN.id}` },
    });
    expect(taskFromRun(RUN).contextId).toBe(RUN.id);
  });

  it("speaks 0.3 shapes to 0.3 clients", () => {
    const task = taskFromRun({ ...RUN, status: "awaiting_plan_approval" });
    expect(toLegacyTask(task)).toMatchObject({
      kind: "task",
      id: RUN.id,
      status: { state: "input-required", message: { kind: "message", role: "agent" } },
    });
    expect(
      toLegacyEvent(statusUpdateOf(taskFromRun({ ...RUN, status: "completed" }))),
    ).toMatchObject({ kind: "status-update", final: true, status: { state: "completed" } });
  });

  it("reads text from 1.0 and 0.3 messages and an input object from a data part", () => {
    const modern = MessageInputSchema.parse({
      messageId: "m1",
      role: "ROLE_USER",
      parts: [{ text: "Map acme.example" }, { data: { url: "acme.example" } }],
    });
    expect(messageContent(modern)).toEqual({
      text: "Map acme.example",
      data: { url: "acme.example" },
    });
    const legacy = MessageInputSchema.parse({
      kind: "message",
      messageId: "m2",
      role: "user",
      parts: [{ kind: "text", text: "Hello" }],
    });
    expect(messageContent(legacy)).toEqual({ text: "Hello", data: null });
  });
});
