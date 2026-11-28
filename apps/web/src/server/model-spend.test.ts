import { modelSpend, withTenant } from "@delegate/db";
import type { RunByok, RunEvent } from "@delegate/runtime/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { type AppDatabase, createPgliteAppDatabase } from "./db";
import { RunHandoffError } from "./execute-run";
import { settleRunSpend } from "./model-spend";
import { createRuntimeRunner, loadRepoPrompts } from "./runtime-runner";
import { resolveGuest } from "./session";

let app: AppDatabase;

beforeAll(async () => {
  app = await createPgliteAppDatabase();
});

afterAll(async () => {
  await app.close();
});

describe("settleRunSpend", () => {
  it("a run settled again with the same total is charged once", async () => {
    const { session } = await resolveGuest(app, undefined, "s".repeat(32));
    const at = new Date("2026-11-28T10:00:00Z");
    const settle = (runId: string, microUsd: number) =>
      settleRunSpend({ app }, { ...session, runId, microUsd, tokens: 1000, at });
    const first = "11111111-1111-4111-8111-111111111111";
    expect(await settle(first, 1_200_000)).toBe(1_200_000);
    expect(await settle(first, 1_200_000)).toBe(1_200_000);
    expect(await settle("22222222-2222-4222-8222-222222222222", 300_000.4)).toBe(1_500_000);
    const rows = await withTenant(app.db, session.userId, (tx) => tx.select().from(modelSpend));
    expect(rows.map((row) => [row.month, row.microUsd, row.tokens])).toEqual([
      ["2026-11-01", 1_500_000, 2000],
    ]);
  });

  it("a run parked for plan approval and then resumed is charged everything it spent", async () => {
    const { session } = await resolveGuest(app, undefined, "p".repeat(32));
    const scope = { workspaceId: session.workspaceId, userId: session.userId };
    const runId = "33333333-3333-4333-8333-333333333333";
    const at = new Date("2026-11-28T10:00:00Z");
    const byok: RunByok = {
      credentials: [{ credentialId: "cred-1", providerId: "anthropic", values: {} }],
      roles: {
        planner: [],
        worker: [
          {
            credentialId: "cred-1",
            model: "visitor-model",
            contextWindow: 200_000,
            supportsTools: true,
            price: null,
          },
        ],
        fast: [],
      },
      fallbackToFree: false,
      caps: { runMicroUsd: 2_000_000, monthRemainingMicroUsd: 20_000_000, unpricedTokens: 300_000 },
    };
    const usage = (costMicroUsd: number) => ({
      inputTokens: 1000,
      outputTokens: 200,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      costMicroUsd,
      provider: "anthropic",
      model: "visitor-model",
      role: "worker" as const,
      ordering: "configured" as const,
      ownKey: true,
    });
    const parking = new AbortController();
    const runner = createRuntimeRunner({
      env: { DELEGATE_BYOK: "1" },
      flags: { byok: true },
      loadPrompts: loadRepoPrompts,
      byok: () => Promise.resolve(byok),
      runMission: async (options) => {
        await options.emit({ runId, type: "usage.updated", payload: usage(30_000) });
        parking.abort(new RunHandoffError("park"));
        return { status: "failed" };
      },
      resumeMission: async (options) => {
        await options.emit({ runId, type: "usage.updated", payload: usage(1_900_000) });
        await options.emit({ runId, type: "run.completed", payload: { summary: "done" } });
        return { status: "completed", resumed: true, skippedSteps: [], rerunSteps: [] };
      },
      settleSpend: (settling, spend) => settleRunSpend({ app }, { ...settling, ...spend, at }),
    });
    const logged: RunEvent[] = [];
    const slice = (signal: AbortSignal, resumeFrom?: readonly RunEvent[]) =>
      runner({
        runId,
        missionId: "company-xray",
        input: { url: "https://example.com/" },
        emit: (draft) => {
          logged.push({
            runId,
            seq: logged.length + 1,
            at: at.toISOString(),
            ...draft,
          } as unknown as RunEvent);
          return Promise.resolve();
        },
        signal,
        awaitPlanApproval: () => Promise.resolve({ decision: "approved" as const }),
        planApprover: { type: "guest", id: session.userId },
        scope,
        ...(resumeFrom === undefined ? {} : { resumeFrom }),
      });
    await slice(parking.signal);
    await slice(new AbortController().signal, [...logged]);
    const rows = await withTenant(app.db, session.userId, (tx) => tx.select().from(modelSpend));
    expect(rows.map((row) => [row.month, row.microUsd, row.tokens])).toEqual([
      ["2026-11-01", 1_930_000, 2400],
    ]);
  });
});
