import { type RunView } from "@delegate/sdk";
import { describe, expect, it } from "vitest";
import { z } from "zod";

import { handleMcpHttpRequest } from "./http";
import { type DelegateBackend, type ServerOptions } from "./server";
import { MCP_2026_META, MCP_REVISION_2026 } from "./stateless-2026";
import { MCP_TASKS_EXTENSION, taskFromRun } from "./tasks";

const RUN_ID = "7d1d4f3e-2b8e-4c41-9e0f-3c2b1a0d9e8f";
const OTHER_RUN = "1b9d6bcd-bbfd-4b2d-9b5d-ab8dfbbd4bed";
const ENDPOINT = "https://delegate.example/api/mcp";
const OPTIONS: ServerOptions = {
  missions: [{ id: "company-xray", title: "Company X-ray", description: "Brief" }],
  revisions: { stateless2026: true, tasks: true },
};

function run(overrides: Partial<RunView> = {}): RunView {
  return {
    id: RUN_ID,
    mission: "company-xray",
    status: "planning",
    terminal: false,
    createdAt: "2026-11-28T10:00:00.000Z",
    finishedAt: null,
    totals: { inputTokens: 0, outputTokens: 0, costMicroUsd: 0, toolCalls: 0 },
    pendingPlan: null,
    pendingApprovals: [],
    steps: [],
    artifacts: [],
    deliverable: null,
    summary: null,
    error: null,
    ...overrides,
  };
}

function backend(initial: Partial<RunView> = {}) {
  let current = run(initial);
  const cancelled: string[] = [];
  const decisions: string[] = [];
  const value: DelegateBackend = {
    startMission: () =>
      Promise.resolve({ runId: RUN_ID, webUrl: `https://delegate.example/runs/${RUN_ID}` }),
    startAutopilot: () =>
      Promise.resolve({ runId: RUN_ID, webUrl: `https://delegate.example/runs/${RUN_ID}` }),
    getRun: (runId) => Promise.resolve(runId === RUN_ID ? current : null),
    listRuns: () => Promise.resolve([]),
    decidePlan: (_runId, decision) => {
      decisions.push(decision.decision);
      current = { ...current, status: "running", pendingPlan: null };
      return Promise.resolve({ decision: decision.decision });
    },
    getArtifact: () => Promise.resolve(null),
    runUrl: (runId) => `https://delegate.example/runs/${runId}`,
    cancelRun: (runId) => {
      if (runId !== RUN_ID) return Promise.resolve(null);
      cancelled.push(runId);
      current = {
        ...current,
        status: "failed",
        terminal: true,
        finishedAt: "2026-11-28T10:05:00.000Z",
        error: { code: "cancelled", message: "Cancelled from an MCP client." },
      };
      return Promise.resolve(current);
    },
  };
  return {
    backend: value,
    cancelled,
    decisions,
    set: (changes: Partial<RunView>) => {
      current = { ...current, ...changes };
    },
  };
}

function call(
  method: string,
  params: Record<string, unknown>,
  capabilities: Record<string, unknown> = { extensions: { [MCP_TASKS_EXTENSION]: {} } },
): Request {
  return new Request(ENDPOINT, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      "mcp-protocol-version": MCP_REVISION_2026,
      "mcp-method": method,
      ...(typeof params.name === "string" ? { "mcp-name": params.name } : {}),
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method,
      params: {
        ...params,
        _meta: {
          [MCP_2026_META.protocolVersion]: MCP_REVISION_2026,
          [MCP_2026_META.clientCapabilities]: capabilities,
        },
      },
    }),
  });
}

const ResultSchema = z.object({ result: z.record(z.string(), z.unknown()) });
const ErrorSchema = z.object({ error: z.object({ code: z.number(), message: z.string() }) });

async function result(response: Response): Promise<Record<string, unknown>> {
  expect(response.status).toBe(200);
  return ResultSchema.parse(await response.json()).result;
}

describe("MCP Tasks for missions and saved agents", () => {
  it("start_mission with task augmentation returns a task id equal to the run id", async () => {
    const { backend: using } = backend();
    const created = await result(
      await handleMcpHttpRequest(
        call("tools/call", {
          name: "start_mission",
          arguments: { missionId: "company-xray", input: { url: "acme.example" } },
        }),
        using,
        OPTIONS,
      ),
    );
    expect(created).toMatchObject({ resultType: "task", taskId: RUN_ID, status: "working" });
    expect(created.createdAt).toBe("2026-11-28T10:00:00.000Z");
    expect(typeof created.pollIntervalMs).toBe("number");
    expect(created.ttlMs).toBeGreaterThan(0);
    const plain = await result(
      await handleMcpHttpRequest(
        call(
          "tools/call",
          {
            name: "start_mission",
            arguments: { missionId: "company-xray", input: { url: "acme.example" } },
          },
          {},
        ),
        using,
        OPTIONS,
      ),
    );
    expect(plain.resultType).toBe("complete");
    expect(plain.taskId).toBeUndefined();
  });

  it("tasks/get maps a waiting-for-plan run to input_required", async () => {
    const fake = backend({
      status: "awaiting_plan_approval",
      pendingPlan: [{ id: "research", objective: "Research", status: "pending" }],
    });
    const task = await result(
      await handleMcpHttpRequest(
        call(
          "tasks/get",
          { taskId: RUN_ID },
          { elicitation: {}, extensions: { [MCP_TASKS_EXTENSION]: {} } },
        ),
        fake.backend,
        OPTIONS,
      ),
    );
    expect(task).toMatchObject({
      resultType: "complete",
      taskId: RUN_ID,
      status: "input_required",
    });
    const requests = z
      .record(
        z.string(),
        z.object({
          method: z.literal("elicitation/create"),
          params: z.object({ mode: z.string() }),
        }),
      )
      .parse(task.inputRequests);
    expect(requests["plan-decision"]?.params.mode).toBe("form");
    const update = await result(
      await handleMcpHttpRequest(
        call("tasks/update", {
          taskId: RUN_ID,
          inputResponses: {
            "plan-decision": { action: "accept", content: { decision: "approve" } },
          },
        }),
        fake.backend,
        OPTIONS,
      ),
    );
    expect(update.resultType).toBe("complete");
    expect(fake.decisions).toEqual(["approved"]);
  });

  it("tasks/get returns the deliverable of a completed run and the error of a failed one", async () => {
    const fake = backend({
      status: "completed",
      terminal: true,
      finishedAt: "2026-11-28T10:03:00.000Z",
      deliverable: {
        artifactId: "brief",
        kind: "company-xray-brief",
        title: "Brief",
        version: 1,
        content: { ok: 1 },
      },
    });
    const done = await result(
      await handleMcpHttpRequest(call("tasks/get", { taskId: RUN_ID }), fake.backend, OPTIONS),
    );
    expect(done).toMatchObject({ status: "completed", lastUpdatedAt: "2026-11-28T10:03:00.000Z" });
    const content = z
      .object({ content: z.array(z.object({ type: z.literal("text"), text: z.string() })) })
      .parse(done.result);
    expect(JSON.parse(content.content[0]?.text ?? "{}")).toMatchObject({
      deliverable: { kind: "company-xray-brief" },
    });
    fake.set({
      status: "failed",
      error: { code: "fetch_failed", message: "The site refused every fetch." },
    });
    const failed = await result(
      await handleMcpHttpRequest(call("tasks/get", { taskId: RUN_ID }), fake.backend, OPTIONS),
    );
    expect(failed).toMatchObject({
      status: "failed",
      error: { message: "The site refused every fetch." },
    });
  });

  it("tasks/cancel cancels the run and returns cancelled", async () => {
    const fake = backend({ status: "running" });
    const cancelled = await result(
      await handleMcpHttpRequest(call("tasks/cancel", { taskId: RUN_ID }), fake.backend, OPTIONS),
    );
    expect(cancelled).toMatchObject({
      resultType: "complete",
      taskId: RUN_ID,
      status: "cancelled",
    });
    expect(fake.cancelled).toEqual([RUN_ID]);
    const after = await result(
      await handleMcpHttpRequest(call("tasks/get", { taskId: RUN_ID }), fake.backend, OPTIONS),
    );
    expect(after.status).toBe("cancelled");
  });

  it("another workspace's task id returns not found", async () => {
    const fake = backend();
    for (const method of ["tasks/get", "tasks/cancel", "tasks/update"]) {
      const response = await handleMcpHttpRequest(
        call(method, { taskId: OTHER_RUN, inputResponses: {} }),
        fake.backend,
        OPTIONS,
      );
      const body = ErrorSchema.parse(await response.json());
      expect(body.error.code, method).toBe(-32602);
      expect(body.error.message, method).toContain("not found");
    }
    expect(fake.cancelled).toEqual([]);
  });

  it("offers tasks only while the extension is switched on", async () => {
    const { backend: using } = backend();
    const off: ServerOptions = { ...OPTIONS, revisions: { stateless2026: true } };
    const discovered = await result(
      await handleMcpHttpRequest(call("server/discover", {}), using, off),
    );
    expect(discovered.capabilities).toEqual({ tools: {} });
    const get = await handleMcpHttpRequest(call("tasks/get", { taskId: RUN_ID }), using, off);
    expect(get.status).toBe(404);
    const on = await result(
      await handleMcpHttpRequest(call("server/discover", {}), using, OPTIONS),
    );
    expect(on.capabilities).toEqual({ tools: {}, extensions: { [MCP_TASKS_EXTENSION]: {} } });
  });

  it("maps every run state to a task state", () => {
    expect(taskFromRun(run({ status: "planning" })).status).toBe("working");
    expect(taskFromRun(run({ status: "running" })).status).toBe("working");
    expect(taskFromRun(run({ status: "awaiting_plan_approval" })).status).toBe("input_required");
    expect(taskFromRun(run({ status: "awaiting_approval" })).status).toBe("input_required");
    expect(taskFromRun(run({ status: "completed", terminal: true })).status).toBe("completed");
    expect(taskFromRun(run({ status: "failed", terminal: true })).status).toBe("failed");
    expect(
      taskFromRun(
        run({ status: "failed", terminal: true, error: { code: "cancelled", message: "x" } }),
      ).status,
    ).toBe("cancelled");
  });
});
