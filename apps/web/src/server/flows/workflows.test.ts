import { createHmac, randomUUID } from "node:crypto";

import { readWorkflowEvents } from "@delegate/db/agent-flows";
import { createDbCodeProjectStore } from "@delegate/db/studio-code";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

import { type FlowGraph, WorkflowDraftSchema } from "@/lib/flows/graph";
import { nextScheduledTick } from "@/lib/flows/schedule";

import { agentStore } from "../agents/store";
import { type AppDatabase, createPgliteAppDatabase } from "../db";
import { getWorkflowRun, listWorkflowRuns } from "@delegate/db/agent-flows";
import {
  createBackground,
  PUBLIC_TEST_ADDRESS,
  TEST_ORIGIN,
  workspaceWithToken,
} from "../v1/testing";
import {
  handleCancelWorkflowRun,
  handleListWorkflowRuns,
  handleRerunWorkflowRun,
  handleUpdateWorkflow,
  handleWorkflowHook,
} from "./api";
import { cancelWorkflowRun, processWorkflowRun } from "./engine";
import { createFlowHttp } from "./http";
import { delaySecondsUntil, type FlowMessage, vercelFlowQueue } from "./queue";
import { fireWorkflowTick, processFlowMessage } from "./schedule";
import {
  agentSpec,
  flowTestApi,
  localFetch,
  type LocalServer,
  localServer,
  testClock,
  testFlowDeps,
} from "./testing";
import { emitDataChange, startWorkflowRun } from "./triggers";
import { createWorkflow, rotateEntryToken } from "./workflows";

let app: AppDatabase;
const background = createBackground();
const servers: LocalServer[] = [];

beforeAll(async () => {
  app = await createPgliteAppDatabase();
});

afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => server.close()));
});

afterAll(async () => {
  await background.stop();
  await app.close();
});

const at = { x: 0, y: 0 };

function draft(name: string, graph: FlowGraph) {
  return WorkflowDraftSchema.parse({ name, enabled: true, graph });
}

async function workspace(name: string) {
  const { session } = await workspaceWithToken(app, name);
  const agent = await agentStore(app, session).create(agentSpec(name));
  return { session, agent };
}

async function eventsOf(session: { userId: string; workspaceId: string }, runId: string) {
  return readWorkflowEvents(app.db, session, runId);
}

describe("workflow runs", () => {
  it("fires on its webhook and runs agent, condition, HTTP request and notification", async () => {
    const server = await localServer((request) =>
      request.path === "/api/leads"
        ? { status: 201, body: { id: "lead_42" } }
        : { status: 200, body: { ok: true } },
    );
    servers.push(server);
    const { session, agent } = await workspace("hooked-flow");
    const api = flowTestApi(app, background, (prompt) =>
      prompt.includes("dana@acme.example")
        ? "URGENT: Dana at Acme wants a demo this week."
        : "Nothing to do.",
    );
    const deps = testFlowDeps(api, {
      http: createFlowHttp({
        resolveDns: () => Promise.resolve([PUBLIC_TEST_ADDRESS]),
        fetchImpl: localFetch(server),
      }),
    });
    const workflow = await createWorkflow(
      app,
      session,
      agent.id,
      draft("Lead triage", {
        nodes: [
          {
            id: "hook",
            kind: "trigger",
            label: "Webhook",
            position: at,
            trigger: { kind: "webhook" },
          },
          {
            id: "ask",
            kind: "step",
            label: "Triage",
            position: at,
            retries: 0,
            step: {
              kind: "agent",
              agentId: agent.id,
              message: "Triage this lead: {{trigger.body.email}}",
            },
          },
          {
            id: "check",
            kind: "step",
            label: "Urgent?",
            position: at,
            retries: 0,
            step: { kind: "condition", expression: 'steps.ask.output.text contains "urgent"' },
          },
          {
            id: "post",
            kind: "step",
            label: "Create lead",
            position: at,
            retries: 0,
            step: {
              kind: "http",
              method: "POST",
              url: "https://crm.example/api/leads",
              headers: [{ name: "X-Source", value: "delegate" }],
              secretHeaders: ["Authorization"],
              body: '{"email": "{{trigger.body.email}}", "summary": "{{steps.ask.output.text}}"}',
              capture: "json",
            },
          },
          {
            id: "notify",
            kind: "step",
            label: "Tell sales",
            position: at,
            retries: 0,
            step: {
              kind: "notify",
              channel: "slack",
              text: "New urgent lead {{trigger.body.email}} ({{steps.post.output.body.id}})",
              to: null,
            },
          },
        ],
        edges: [
          { id: "e1", source: "hook", target: "ask", port: "next" },
          { id: "e2", source: "ask", target: "check", port: "next" },
          { id: "e3", source: "check", target: "post", port: "true" },
          { id: "e4", source: "post", target: "notify", port: "next" },
        ],
      }),
      {
        post: { headers: { Authorization: "Bearer crm-test-token" } },
        notify: { url: "https://hooks.slack.com/services/T000/B000/flowtest" },
      },
      deps,
    );
    expect(workflow.secretHints.notify?.url).toBe("hooks.slack.com/…test");
    const token = await rotateEntryToken(app, session, workflow.id);
    expect(token).not.toBeNull();

    const response = await handleWorkflowHook(
      new Request(`${TEST_ORIGIN}/api/hooks/workflows/${token ?? ""}`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-forwarded-for": "203.0.113.9" },
        body: JSON.stringify({ email: "dana@acme.example" }),
      }),
      token ?? "",
      { api, flows: deps, env: {} },
    );
    expect(response.status).toBe(202);
    const { runId } = (await response.json()) as { runId: string };
    await background.settle();

    const run = await getWorkflowRun(app.db, session, runId);
    expect(run?.status).toBe("succeeded");
    const events = await eventsOf(session, runId);
    const succeeded = events.filter((event) => event.type === "step.succeeded");
    expect(succeeded.map((event) => event.nodeId)).toEqual(["ask", "check", "post", "notify"]);
    expect(succeeded.find((event) => event.nodeId === "check")?.payload.port).toBe("true");
    for (const nodeId of ["ask", "check", "post", "notify"]) {
      const started = events.find(
        (event) => event.type === "step.started" && event.nodeId === nodeId,
      );
      expect(started?.payload.input, nodeId).toBeDefined();
      const done = succeeded.find((event) => event.nodeId === nodeId);
      expect(typeof done?.payload.durationMs).toBe("number");
    }
    expect(events.at(-1)?.type).toBe("run.succeeded");

    const lead = server.received.find((request) => request.path === "/api/leads");
    expect(lead?.method).toBe("POST");
    expect(lead?.headers.authorization).toBe("Bearer crm-test-token");
    expect(lead?.headers["x-source"]).toBe("delegate");
    expect(JSON.parse(lead?.body ?? "{}")).toEqual({
      email: "dana@acme.example",
      summary: "URGENT: Dana at Acme wants a demo this week.",
    });
    const slack = server.received.find((request) => request.path.startsWith("/services/"));
    expect(JSON.parse(slack?.body ?? "{}")).toEqual({
      text: "New urgent lead dana@acme.example (lead_42)",
    });
    const posted = succeeded.find((event) => event.nodeId === "post")?.payload.output as {
      status: number;
      body: { id: string };
    };
    expect(posted.status).toBe(201);
    expect(posted.body.id).toBe("lead_42");
  });

  it("retries a step that fails twice and then succeeds", async () => {
    let calls = 0;
    const server = await localServer(() => {
      calls += 1;
      return calls <= 2 ? { status: 503, body: { busy: true } } : { status: 200, body: { ok: 1 } };
    });
    servers.push(server);
    const { session, agent } = await workspace("retry-flow");
    const clock = testClock();
    const deps = testFlowDeps(
      flowTestApi(app, background, () => "unused"),
      {
        now: clock.now,
        sleep: clock.sleep,
        http: createFlowHttp({
          resolveDns: () => Promise.resolve([PUBLIC_TEST_ADDRESS]),
          fetchImpl: localFetch(server),
        }),
      },
    );
    const workflow = await createWorkflow(
      app,
      session,
      agent.id,
      draft("Flaky ping", {
        nodes: [
          {
            id: "start",
            kind: "trigger",
            label: "Manual",
            position: at,
            trigger: { kind: "manual" },
          },
          {
            id: "ping",
            kind: "step",
            label: "Ping",
            position: at,
            retries: 3,
            step: {
              kind: "http",
              method: "GET",
              url: "https://status.example/ping",
              headers: [],
              secretHeaders: [],
              body: "",
              capture: "json",
            },
          },
        ],
        edges: [{ id: "e1", source: "start", target: "ping", port: "next" }],
      }),
      {},
      deps,
    );
    const started = await startWorkflowRun(app, session, workflow, { body: {} }, deps);
    if (!started.ok) throw new Error(started.message);
    await background.settle();
    const events = await eventsOf(session, started.runId);
    const failures = events.filter((event) => event.type === "step.failed");
    expect(failures.map((event) => event.payload.attempt)).toEqual([1, 2]);
    expect(failures.every((event) => typeof event.payload.retryAt === "string")).toBe(true);
    expect(String(failures[0]?.payload.error)).toContain("503");
    const success = events.find((event) => event.type === "step.succeeded");
    expect(success?.payload.attempt).toBe(3);
    expect(calls).toBe(3);
    expect((await getWorkflowRun(app.db, session, started.runId))?.status).toBe("succeeded");
  });

  it("parks past the time budget and resumes from its last step", async () => {
    const server = await localServer(() => ({ status: 200, body: { slow: true } }));
    servers.push(server);
    const { session, agent } = await workspace("budget-flow");
    const clock = testClock();
    const deps = testFlowDeps(
      flowTestApi(app, background, () => "unused"),
      {
        now: clock.now,
        sleep: clock.sleep,
        sliceMs: 1_000,
        http: createFlowHttp({
          resolveDns: () => Promise.resolve([PUBLIC_TEST_ADDRESS]),
          fetchImpl: localFetch(server, () => {
            clock.advance(5_000);
          }),
        }),
      },
    );
    const workflow = await createWorkflow(
      app,
      session,
      agent.id,
      draft("Long job", {
        nodes: [
          {
            id: "start",
            kind: "trigger",
            label: "Manual",
            position: at,
            trigger: { kind: "manual" },
          },
          {
            id: "prepare",
            kind: "step",
            label: "Prepare",
            position: at,
            retries: 0,
            step: { kind: "transform", fields: [{ name: "who", value: "{{trigger.body.who}}" }] },
          },
          {
            id: "slow",
            kind: "step",
            label: "Slow call",
            position: at,
            retries: 0,
            step: {
              kind: "http",
              method: "POST",
              url: "https://jobs.example/run",
              headers: [],
              secretHeaders: [],
              body: '{"who": "{{steps.prepare.output.who}}"}',
              capture: "json",
            },
          },
          {
            id: "wrap",
            kind: "step",
            label: "Wrap up",
            position: at,
            retries: 0,
            step: {
              kind: "transform",
              fields: [{ name: "done", value: "{{steps.slow.output.body.slow}}" }],
            },
          },
        ],
        edges: [
          { id: "e1", source: "start", target: "prepare", port: "next" },
          { id: "e2", source: "prepare", target: "slow", port: "next" },
          { id: "e3", source: "slow", target: "wrap", port: "next" },
        ],
      }),
      {},
      deps,
    );
    const started = await startWorkflowRun(app, session, workflow, { body: { who: "ops" } }, deps);
    if (!started.ok) throw new Error(started.message);
    await background.settle();

    const parked = await getWorkflowRun(app.db, session, started.runId);
    expect(parked?.status).toBe("running");
    let events = await eventsOf(session, started.runId);
    expect(events.at(-1)?.type).toBe("run.yielded");
    expect(events.at(-1)?.payload.reason).toBe("time_budget");
    const continuation = deps.queue.sent.find(
      (
        entry,
      ): entry is { message: Extract<FlowMessage, { kind: "run" }>; notBefore: Date | undefined } =>
        entry.message.kind === "run" && entry.message.runId === started.runId,
    );
    expect(continuation).toBeDefined();

    expect(await processWorkflowRun(app, session, started.runId, deps)).toBe("succeeded");
    events = await eventsOf(session, started.runId);
    const startedSteps = events
      .filter((event) => event.type === "step.started")
      .map((event) => event.nodeId);
    expect(startedSteps).toEqual(["prepare", "slow", "wrap"]);
    expect(server.received).toHaveLength(1);
    const wrap = events.find((event) => event.type === "step.succeeded" && event.nodeId === "wrap");
    expect(wrap?.payload.output).toEqual({ done: true });
  });
});

describe("signed inbound webhooks", () => {
  it("starts a run only for a request signed with the saved secret", async () => {
    const { session, agent } = await workspace("signed-hook");
    const deps = testFlowDeps(flowTestApi(app, background, () => "unused"));
    const secret = ["github", "hook", "secret", "1"].join("-");
    const workflow = await createWorkflow(
      app,
      session,
      agent.id,
      draft("Signed", {
        nodes: [
          {
            id: "hook",
            kind: "trigger",
            label: "GitHub push",
            position: at,
            trigger: { kind: "webhook", verify: "github" },
          },
          {
            id: "note",
            kind: "step",
            label: "Note",
            position: at,
            retries: 0,
            step: { kind: "transform", fields: [{ name: "ref", value: "{{trigger.body.ref}}" }] },
          },
        ],
        edges: [{ id: "e1", source: "hook", target: "note", port: "next" }],
      }),
      { hook: { signingSecret: secret } },
      deps,
    );
    expect(workflow.secretHints.hook?.signingSecret).toBe("…et-1");
    const token = (await rotateEntryToken(app, session, workflow.id)) ?? "";
    const body = JSON.stringify({ ref: "refs/heads/main" });
    const post = (headers: Record<string, string>) =>
      handleWorkflowHook(
        new Request(`${TEST_ORIGIN}/api/hooks/workflows/${token}`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-forwarded-for": "203.0.113.30",
            ...headers,
          },
          body,
        }),
        token,
        { api: deps.api, flows: deps, env: {} },
      );
    const unsigned = await post({});
    expect(unsigned.status).toBe(401);
    const forged = await post({
      "x-hub-signature-256": `sha256=${createHmac("sha256", "wrong").update(body).digest("hex")}`,
    });
    expect(forged.status).toBe(401);
    expect(await listWorkflowRuns(app.db, session, workflow.id, 10)).toHaveLength(0);
    const signed = await post({
      "x-hub-signature-256": `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`,
    });
    expect(signed.status).toBe(202);
    await background.settle();
    expect(await listWorkflowRuns(app.db, session, workflow.id, 10)).toHaveLength(1);
  });

  it("refuses to save signature checking without a secret", async () => {
    const { session, agent } = await workspace("unsigned-hook");
    const deps = testFlowDeps(flowTestApi(app, background, () => "unused"));
    await expect(
      createWorkflow(
        app,
        session,
        agent.id,
        draft("No secret", {
          nodes: [
            {
              id: "hook",
              kind: "trigger",
              label: "Stripe",
              position: at,
              trigger: { kind: "webhook", verify: "stripe" },
            },
            {
              id: "note",
              kind: "step",
              label: "Note",
              position: at,
              retries: 0,
              step: { kind: "transform", fields: [{ name: "x", value: "1" }] },
            },
          ],
          edges: [{ id: "e1", source: "hook", target: "note", port: "next" }],
        }),
        {},
        deps,
      ),
    ).rejects.toThrow("Stripe: paste the signing secret the sender uses.");
  });
});

describe("stopping and re-running workflow runs", () => {
  function waitingDraft(name: string, enabled = true) {
    return WorkflowDraftSchema.parse({
      name,
      enabled,
      graph: {
        nodes: [
          {
            id: "start",
            kind: "trigger",
            label: "Manual",
            position: at,
            trigger: { kind: "manual" },
          },
          {
            id: "pause",
            kind: "step",
            label: "Pause",
            position: at,
            retries: 0,
            step: { kind: "wait", seconds: 3_600 },
          },
          {
            id: "after",
            kind: "step",
            label: "After",
            position: at,
            retries: 0,
            step: { kind: "transform", fields: [{ name: "who", value: "{{trigger.body.who}}" }] },
          },
        ],
        edges: [
          { id: "e1", source: "start", target: "pause", port: "next" },
          { id: "e2", source: "pause", target: "after", port: "next" },
        ],
      },
    });
  }

  function bearer(method: string, path: string, token: string, body?: unknown): Request {
    return new Request(`${TEST_ORIGIN}${path}`, {
      method,
      headers: {
        authorization: `Bearer ${token}`,
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  }

  it("cancels a waiting run, refuses a second cancel and re-runs it with the same input", async () => {
    const { session, token } = await workspaceWithToken(app, "cancel-flow");
    const agent = await agentStore(app, session).create(agentSpec("cancel-flow"));
    const deps = testFlowDeps(flowTestApi(app, background, () => "unused"));
    const workflow = await createWorkflow(app, session, agent.id, waitingDraft("Pauses"), {}, deps);
    const started = await startWorkflowRun(app, session, workflow, { body: { who: "ops" } }, deps);
    if (!started.ok) throw new Error(started.message);
    await background.settle();
    expect((await getWorkflowRun(app.db, session, started.runId))?.status).toBe("waiting");

    const flowDeps = { api: deps.api, flows: deps, env: {} };
    const path = `/api/workflows/${workflow.id}/runs/${started.runId}`;
    const cancelled = await handleCancelWorkflowRun(
      bearer("POST", `${path}/cancel`, token, {}),
      workflow.id,
      started.runId,
      flowDeps,
    );
    expect(cancelled.status).toBe(200);
    const run = await getWorkflowRun(app.db, session, started.runId);
    expect(run?.status).toBe("cancelled");
    expect(run?.error).toBe("Cancelled by you.");
    expect((await eventsOf(session, started.runId)).at(-1)?.type).toBe("run.cancelled");
    expect(await processWorkflowRun(app, session, started.runId, deps)).toBe("finished");
    expect((await getWorkflowRun(app.db, session, started.runId))?.status).toBe("cancelled");

    const again = await handleCancelWorkflowRun(
      bearer("POST", `${path}/cancel`, token, {}),
      workflow.id,
      started.runId,
      flowDeps,
    );
    expect(again.status).toBe(409);

    const rerun = await handleRerunWorkflowRun(
      bearer("POST", `${path}/rerun`, token, {}),
      workflow.id,
      started.runId,
      flowDeps,
    );
    expect(rerun.status).toBe(201);
    const { runId } = (await rerun.json()) as { runId: string };
    await background.settle();
    const copy = await getWorkflowRun(app.db, session, runId);
    expect(copy?.triggerPayload).toMatchObject({ body: { who: "ops" }, rerunOf: started.runId });

    const list = await handleListWorkflowRuns(
      bearer("GET", `/api/workflows/${workflow.id}/runs?status=cancelled`, token),
      workflow.id,
      flowDeps,
    );
    const listed = (await list.json()) as { data: { id: string }[]; nextCursor: string | null };
    expect(listed.data.map((entry) => entry.id)).toEqual([started.runId]);
    expect(listed.nextCursor).toBeNull();
  });

  it("stops running and waiting runs when the workflow is turned off", async () => {
    const { session, token } = await workspaceWithToken(app, "switch-off-flow");
    const agent = await agentStore(app, session).create(agentSpec("switch-off-flow"));
    const deps = testFlowDeps(flowTestApi(app, background, () => "unused"));
    const workflow = await createWorkflow(app, session, agent.id, waitingDraft("Off"), {}, deps);
    const ids: string[] = [];
    for (const who of ["a", "b"]) {
      const started = await startWorkflowRun(app, session, workflow, { body: { who } }, deps);
      if (!started.ok) throw new Error(started.message);
      ids.push(started.runId);
    }
    await background.settle();
    const response = await handleUpdateWorkflow(
      bearer("PATCH", `/api/workflows/${workflow.id}`, token, {
        draft: waitingDraft("Off", false),
        secrets: {},
        version: workflow.version,
      }),
      workflow.id,
      { api: deps.api, flows: deps, env: {} },
    );
    expect(response.status).toBe(200);
    for (const id of ids) {
      const run = await getWorkflowRun(app.db, session, id);
      expect(run?.status).toBe("cancelled");
      expect(run?.error).toBe("Cancelled because the workflow was turned off.");
    }
    expect(await cancelWorkflowRun(app, session, ids[0] ?? "", deps, "user")).toBe("finished");
  });
});

describe("database change trigger", () => {
  it("fires workflows subscribed to a table of a project in the same workspace", async () => {
    const { session, agent } = await workspace("data-flow");
    const other = await workspace("data-flow-other");
    const deps = testFlowDeps(flowTestApi(app, background, () => "unused"));
    const projectId = randomUUID();
    const created = await createDbCodeProjectStore(app.db, session).createProject({
      id: projectId,
      name: "Orders",
      templateId: "vite-react",
    });
    expect(created.ok).toBe(true);
    const graph = (projectRef: string): FlowGraph => ({
      nodes: [
        {
          id: "change",
          kind: "trigger",
          label: "Order inserted",
          position: at,
          trigger: { kind: "data", projectId: projectRef, table: "orders", ops: ["insert"] },
        },
        {
          id: "keep",
          kind: "step",
          label: "Keep total",
          position: at,
          retries: 0,
          step: { kind: "transform", fields: [{ name: "total", value: "{{trigger.row.total}}" }] },
        },
      ],
      edges: [{ id: "e1", source: "change", target: "keep", port: "next" }],
    });
    const mine = await createWorkflow(
      app,
      session,
      agent.id,
      draft("Orders", graph(projectId)),
      {},
      deps,
    );
    await createWorkflow(
      app,
      other.session,
      other.agent.id,
      draft("Snoop", graph(projectId)),
      {},
      deps,
    );

    expect(await emitDataChange(projectId, "orders", "update", { id: 1 }, deps)).toBe(0);
    expect(await emitDataChange(projectId, "orders", "insert", { id: 2, total: 99 }, deps)).toBe(1);
    await background.settle();
    const [row] = await listWorkflowRuns(app.db, session, mine.id, 5);
    const run = await getWorkflowRun(app.db, session, row?.id ?? "");
    expect(run?.status).toBe("succeeded");
    const events = await eventsOf(session, run?.id ?? "");
    const keep = events.find((event) => event.type === "step.succeeded");
    expect(keep?.payload.output).toEqual({ total: 99 });
  });
});

describe("workflow schedules", () => {
  it("computes the next tick for each schedule kind", () => {
    const now = new Date("2026-11-29T10:07:30Z");
    expect(nextScheduledTick({ kind: "every", minutes: 15 }, now).toISOString()).toBe(
      "2026-11-29T10:15:00.000Z",
    );
    expect(nextScheduledTick({ kind: "hourly", minute: 5 }, now).toISOString()).toBe(
      "2026-11-29T11:05:00.000Z",
    );
    expect(nextScheduledTick({ kind: "hourly", minute: 30 }, now).toISOString()).toBe(
      "2026-11-29T10:30:00.000Z",
    );
    expect(
      nextScheduledTick(
        { kind: "daily", time: "08:30", timezone: "Europe/Paris" },
        now,
      ).toISOString(),
    ).toBe("2026-11-30T07:30:00.000Z");
    expect(
      nextScheduledTick(
        { kind: "daily", time: "12:00", timezone: "Europe/Paris" },
        now,
      ).toISOString(),
    ).toBe("2026-11-29T11:00:00.000Z");
    expect(
      nextScheduledTick(
        { kind: "daily", time: "08:30", timezone: "America/New_York" },
        new Date("2027-03-13T14:00:00Z"),
      ).toISOString(),
    ).toBe("2027-03-14T12:30:00.000Z");
  });

  it("queues a delayed tick, fires the run when due and queues the next tick", async () => {
    const { session, agent } = await workspace("scheduled-flow");
    const clock = testClock(Date.parse("2026-11-29T10:07:30Z"));
    const deps = testFlowDeps(
      flowTestApi(app, background, () => "unused"),
      {
        now: clock.now,
        sleep: clock.sleep,
      },
    );
    const workflow = await createWorkflow(
      app,
      session,
      agent.id,
      draft("Every quarter hour", {
        nodes: [
          {
            id: "tick",
            kind: "trigger",
            label: "Schedule",
            position: at,
            trigger: { kind: "schedule", schedule: { kind: "every", minutes: 15 } },
          },
          {
            id: "note",
            kind: "step",
            label: "Note",
            position: at,
            retries: 0,
            step: {
              kind: "transform",
              fields: [{ name: "firedAt", value: "{{trigger.firedAt}}" }],
            },
          },
        ],
        edges: [{ id: "e1", source: "tick", target: "note", port: "next" }],
      }),
      {},
      deps,
    );
    expect(workflow.nextRunAt?.toISOString()).toBe("2026-11-29T10:15:00.000Z");
    expect(deps.queue.sent).toEqual([
      {
        message: {
          kind: "tick",
          target: "workflow",
          id: workflow.id,
          dueAt: "2026-11-29T10:15:00.000Z",
        },
        notBefore: new Date("2026-11-29T10:15:00.000Z"),
      },
    ]);

    const sends: { delaySeconds: number; idempotencyKey: string }[] = [];
    const queue = vercelFlowQueue(
      () =>
        Promise.resolve((_topic, _payload, options) => {
          sends.push(options);
          return Promise.resolve({ messageId: "m1" });
        }),
      () => clock.now().getTime(),
    );
    const first = deps.queue.sent[0];
    if (first === undefined) throw new Error("no tick queued");
    await queue.enqueue(first.message, first.notBefore);
    expect(sends[0]?.delaySeconds).toBe(450);
    expect(sends[0]?.idempotencyKey).toBe(
      `flows-tick:workflow:${workflow.id}:${String(Date.parse("2026-11-29T10:15:00Z"))}`,
    );
    expect(
      delaySecondsUntil(new Date(clock.now().getTime() + 30 * 86_400_000), clock.now().getTime()),
    ).toBe(604_680);
    const retryAt = "2026-11-29T11:00:00.000Z";
    await queue.enqueue(
      { kind: "webhook", workspaceId: session.workspaceId, userId: session.userId, dueAt: retryAt },
      new Date(retryAt),
    );
    expect(sends.at(-1)?.idempotencyKey).toBe(
      `flows-webhook:${session.workspaceId}:${String(Date.parse(retryAt))}`,
    );
    expect(
      await processFlowMessage(
        {
          kind: "webhook",
          workspaceId: session.workspaceId,
          userId: session.userId,
          dueAt: retryAt,
        },
        deps,
      ),
    ).toBe("nothing_due");

    expect(await fireWorkflowTick(app, workflow.id, new Date("2026-11-29T10:15:00Z"), deps)).toBe(
      "early",
    );
    clock.advance(8 * 60_000);
    expect(await fireWorkflowTick(app, workflow.id, new Date("2026-11-29T10:15:00Z"), deps)).toBe(
      "fired",
    );
    expect(await fireWorkflowTick(app, workflow.id, new Date("2026-11-29T10:15:00Z"), deps)).toBe(
      "stale",
    );
    await background.settle();
    const next = deps.queue.sent.at(-1)?.message;
    expect(next).toEqual({
      kind: "tick",
      target: "workflow",
      id: workflow.id,
      dueAt: "2026-11-29T10:30:00.000Z",
    });
  });
});
