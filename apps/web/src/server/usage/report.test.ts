import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { type AppDatabase, createPgliteAppDatabase } from "../db";
import { appendEvent, createRunRecord } from "../runs";
import { type GuestSession, resolveGuest } from "../session";
import { parseUsageWindow, usageReport } from "./report";

let app: AppDatabase;

beforeAll(async () => {
  app = await createPgliteAppDatabase();
});

afterAll(async () => {
  await app.close();
});

function usage(model: string, input: number, output: number, extra: Record<string, unknown> = {}) {
  return {
    type: "usage.updated" as const,
    payload: {
      inputTokens: input,
      outputTokens: output,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      costMicroUsd: 0,
      provider: "pollinations",
      model,
      ...extra,
    },
  };
}

async function run(
  session: GuestSession,
  missionId: string,
  input: Record<string, unknown>,
  events: { type: string; payload: Record<string, unknown> }[],
) {
  const { runId } = await createRunRecord(app, session, {
    missionId,
    input,
    execution: "simulated",
  });
  const ctx = { runId, workspaceId: session.workspaceId, userId: session.userId };
  for (const event of events)
    await appendEvent(app, ctx, event as Parameters<typeof appendEvent>[2]);
  return runId;
}

describe("usage report", () => {
  it("adds up runs, model calls, tokens and fallbacks per project, per mission and per model", async () => {
    const { session } = await resolveGuest(app, undefined, "s".repeat(32));
    const other = await resolveGuest(app, undefined, "s".repeat(32));
    const projectId = randomUUID();
    await run(session, "studio", { projectId, brief: "A bakery site" }, [
      usage("openai-fast", 1_000, 200),
      usage("openai-fast", 500, 100, { estimated: true }),
      {
        type: "model.fallback",
        payload: {
          role: "worker",
          from: { provider: "pollinations", model: "openai-fast" },
          to: { provider: "llm7", model: "gpt-4o-mini" },
          reason: "rate_limited",
        },
      },
      usage("gpt-4o-mini", 300, 50, { ownKey: false }),
    ]);
    await run(session, "company-xray", { url: "https://acme.example/" }, [
      usage("openai-fast", 2_000, 400),
    ]);
    await run(other.session, "company-xray", { url: "https://elsewhere.example/" }, [
      usage("openai-fast", 9_999, 999),
    ]);

    const report = await usageReport(app, session, 30);
    expect(report.totals).toMatchObject({
      runs: 2,
      modelCalls: 4,
      inputTokens: 3_800,
      outputTokens: 750,
      estimatedCalls: 1,
      fallbacks: 1,
    });
    expect(report.projects).toEqual([
      expect.objectContaining({
        projectId,
        name: null,
        runs: 1,
        modelCalls: 3,
        inputTokens: 1_800,
        fallbacks: 1,
      }),
    ]);
    expect(report.missions).toEqual([
      expect.objectContaining({ mission: "company-xray", label: "Company X-ray", modelCalls: 1 }),
    ]);
    expect(
      report.models.map((row) => [row.model, row.runs, row.modelCalls, row.fallbacksFrom]),
    ).toEqual([
      ["openai-fast", 2, 3, 1],
      ["gpt-4o-mini", 1, 1, 0],
    ]);
  });

  it("is empty for a workspace with no runs in the window", async () => {
    const { session } = await resolveGuest(app, undefined, "s".repeat(32));
    const report = await usageReport(app, session, 7);
    expect(report.totals.runs).toBe(0);
    expect(report.models).toEqual([]);
  });

  it("accepts only the offered windows", () => {
    expect(parseUsageWindow("7")).toBe(7);
    expect(parseUsageWindow("90")).toBe(90);
    expect(parseUsageWindow("365")).toBe(30);
    expect(parseUsageWindow(undefined)).toBe(30);
  });
});
