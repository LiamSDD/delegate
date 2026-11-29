import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { TaskSpecSchema, type TaskSpec } from "@/lib/flows/task";

import { agentStore } from "../agents/store";
import { type AppDatabase, createPgliteAppDatabase } from "../db";
import { getRunRecord } from "../runs";
import { createBackground, workspaceWithToken } from "../v1/testing";
import { createTask, runTask, taskHistory } from "./tasks";
import { agentSpec, flowTestApi, type ModelReply, testFlowDeps } from "./testing";

let app: AppDatabase;
const background = createBackground();

beforeAll(async () => {
  app = await createPgliteAppDatabase();
});

afterAll(async () => {
  await background.stop();
  await app.close();
});

function taskSpec(overrides: Partial<TaskSpec> = {}): TaskSpec {
  return TaskSpecSchema.parse({
    title: "Weekly churn summary",
    instructions: "Summarise the accounts at risk this week.",
    inputs: { kind: "pairs", pairs: [{ key: "region", value: "EMEA" }] },
    outputDescription: "Two sentences for the sales lead.",
    outputSchema: null,
    schedule: null,
    ...overrides,
  });
}

async function setup(name: string, reply: ModelReply) {
  const { session } = await workspaceWithToken(app, name);
  const agent = await agentStore(app, session).create(agentSpec(name));
  const deps = testFlowDeps(flowTestApi(app, background, reply));
  return { session, agent, deps };
}

describe("agent tasks", () => {
  it("runs a one-off task as a custom-agent run and stores the output", async () => {
    const prompts: string[] = [];
    const { session, agent, deps } = await setup("task-done", (prompt) => {
      prompts.push(prompt);
      return "Three EMEA accounts are at risk; call Acme first.";
    });
    const task = await createTask(app, session, agent.id, taskSpec(), deps);
    expect(task.nextRunAt).toBeNull();
    const started = await runTask(app, session, task, "manual", deps);
    expect(started.status).toBe("running");
    expect(started.runId).not.toBeNull();
    await background.settle();

    const [run] = await taskHistory(app, session, [task.id], 5, deps);
    expect(run?.status).toBe("done");
    expect(run?.output).toEqual({
      text: "Three EMEA accounts are at risk; call Acme first.",
      data: null,
    });
    expect(run?.model).toBe("fake/fake-worker");
    expect(run?.error).toBeNull();
    expect(run?.durationMs).toBeGreaterThanOrEqual(0);
    expect(run?.finishedAt).not.toBeNull();
    const record = await getRunRecord(app, session.userId, run?.runId ?? "");
    expect(record?.mission).toBe("custom-agent");
    expect(record?.status).toBe("completed");
    expect(prompts.join("\n")).toContain("region: EMEA");
    expect(prompts.join("\n")).toContain("Weekly churn summary");
  });

  it("parses the reply against the output schema", async () => {
    const { session, agent, deps } = await setup(
      "task-schema",
      () => '```json\n{"atRisk": 3, "first": "Acme"}\n```',
    );
    const task = await createTask(
      app,
      session,
      agent.id,
      taskSpec({
        outputSchema: {
          fields: [
            { name: "atRisk", type: "number", description: "accounts at risk" },
            { name: "first", type: "string", description: "who to call first" },
          ],
        },
      }),
      deps,
    );
    await runTask(app, session, task, "manual", deps);
    await background.settle();
    const [run] = await taskHistory(app, session, [task.id], 5, deps);
    expect(run?.status).toBe("done");
    expect(run?.output?.data).toEqual({ atRisk: 3, first: "Acme" });
  });

  it("marks the task failed with the error when the provider fails", async () => {
    const { session, agent, deps } = await setup("task-failed", () => ({ status: 500 }));
    const task = await createTask(app, session, agent.id, taskSpec(), deps);
    await runTask(app, session, task, "manual", deps);
    await background.settle();
    const [run] = await taskHistory(app, session, [task.id], 5, deps);
    expect(run?.status).toBe("failed");
    expect(run?.error).toMatch(/busy right now|model/i);
    expect(run?.output).toBeNull();
    expect(run?.runId).not.toBeNull();
  });
});
