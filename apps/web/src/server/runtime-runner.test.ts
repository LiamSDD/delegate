import { snapshotFromRows } from "@delegate/runtime";
import type {
  RunByok,
  RunEvent,
  RunMissionOptions,
  RunMissionResult,
} from "@delegate/runtime/server";
import { describe, expect, it } from "vitest";

import { createRuntimeRunner, loadRepoPrompts } from "./runtime-runner";
import type { EventDraft } from "./runs";

function capture() {
  const calls: RunMissionOptions[] = [];
  const runMission = async (options: RunMissionOptions): Promise<RunMissionResult> => {
    calls.push(options);
    await options.emit({ runId: options.runId, type: "run.completed", payload: { summary: "ok" } });
    return { status: "completed" };
  };
  return { calls, runMission };
}

const awaitPlanApproval = () => Promise.resolve({ decision: "approved" as const });

async function run(
  env: Record<string, string | undefined>,
  missionId: "company-xray" | "automation-audit" = "company-xray",
) {
  const { calls, runMission } = capture();
  const emitted: EventDraft[] = [];
  const runner = createRuntimeRunner({ env, runMission, loadPrompts: loadRepoPrompts });
  const result = await runner({
    runId: "run-1",
    missionId,
    input: { url: "https://example.com/" },
    emit: (draft) => {
      emitted.push(draft);
      return Promise.resolve();
    },
    signal: new AbortController().signal,
    awaitPlanApproval,
    planApprover: { type: "guest", id: "g-1" },
  });
  return { result, call: calls[0], emitted };
}

describe("createRuntimeRunner", () => {
  it("runs guests as the public demo with the bundled models config and adapts events", async () => {
    const { result, call, emitted } = await run({ NODE_ENV: "production", NVIDIA_API_KEY: "x" });
    expect(result).toEqual({ status: "completed" });
    expect(call?.context).toEqual({ audience: "public-demo", classification: "public" });
    expect(call?.latency).toBe("interactive");
    expect(call?.modelsConfig).toMatchObject({ version: 1 });
    expect(call?.input).toEqual({ url: "https://example.com/" });
    expect(call?.prompts?.synthesis?.name).toBe("company-xray.synthesis");
    expect(emitted).toEqual([{ type: "run.completed", payload: { summary: "ok" } }]);
  });

  it("passes the mission id and the plan approval hook through", async () => {
    const { call } = await run({ NODE_ENV: "production" }, "automation-audit");
    expect(call?.missionId).toBe("automation-audit");
    expect(call?.awaitPlanApproval).toBe(awaitPlanApproval);
    expect(call?.planApprover).toEqual({ type: "guest", id: "g-1" });
    expect(call?.prompts?.analyst?.name).toBe("automation-audit.analyst");
  });

  it("uses the owner audience only with DELEGATE_OWNER_MODE=1 outside production", async () => {
    expect(
      (await run({ NODE_ENV: "development", DELEGATE_OWNER_MODE: "1" })).call?.context.audience,
    ).toBe("owner");
    expect(
      (await run({ NODE_ENV: "production", DELEGATE_OWNER_MODE: "1" })).call?.context.audience,
    ).toBe("public-demo");
  });
});

describe("bring your own key runs", () => {
  const KEY = ["sk-proj-", "abcd1234"].join("");
  const BYOK: RunByok = {
    credentials: [{ credentialId: "cred-1", providerId: "anthropic", values: { apiKey: KEY } }],
    roles: {
      planner: [],
      worker: [
        {
          credentialId: "cred-1",
          model: "claude-opus-5-5",
          contextWindow: 1_000_000,
          supportsTools: true,
          price: null,
        },
      ],
      fast: [],
    },
    fallbackToFree: false,
    caps: { runMicroUsd: 2_000_000, monthRemainingMicroUsd: 20_000_000, unpricedTokens: 300_000 },
  };
  const scope = { workspaceId: "ws-1", userId: "u-1" };

  async function byokRun(
    env: Record<string, string | undefined>,
    runMission: (options: RunMissionOptions) => Promise<RunMissionResult>,
    resumeFrom?: readonly RunEvent[],
    flags = { byok: env.NODE_ENV !== "production" },
    loadedByok: RunByok = BYOK,
  ) {
    const loads: { workspaceId: string; userId: string }[] = [];
    const settled: unknown[] = [];
    const emitted: EventDraft[] = [];
    const runner = createRuntimeRunner({
      env,
      flags,
      runMission,
      resumeMission: async (options) => {
        await runMission({ ...options, missionId: "company-xray", input: {} });
        return { status: "completed", resumed: true, skippedSteps: [], rerunSteps: [] };
      },
      loadPrompts: loadRepoPrompts,
      byok: (loaded) => {
        loads.push(loaded);
        return Promise.resolve(loadedByok);
      },
      settleSpend: (_scope, spend) => {
        settled.push(spend);
        return Promise.resolve();
      },
    });
    const result = await runner({
      runId: "run-1",
      missionId: "company-xray",
      input: { url: "https://example.com/" },
      emit: (draft) => {
        emitted.push(draft);
        return Promise.resolve();
      },
      signal: new AbortController().signal,
      awaitPlanApproval,
      planApprover: { type: "guest", id: "g-1" },
      scope,
      ...(resumeFrom === undefined ? {} : { resumeFrom }),
    });
    return { result, loads, settled, emitted };
  }

  const usageThenFail =
    (calls: RunMissionOptions[]) =>
    async (options: RunMissionOptions): Promise<RunMissionResult> => {
      calls.push(options);
      await options.emit({
        runId: options.runId,
        type: "usage.updated",
        payload: {
          inputTokens: 1000,
          outputTokens: 200,
          cacheReadTokens: 0,
          cacheWriteTokens: 0,
          costMicroUsd: 1_200_000,
          provider: "anthropic",
          model: "claude-opus-5-5",
          role: "worker",
          ordering: "configured",
          ownKey: true,
        },
      });
      await options.emit({
        runId: options.runId,
        type: "run.failed",
        payload: { error: { code: "provider", message: `Incorrect API key provided: ${KEY}` } },
      });
      return { status: "completed" };
    };

  it("a run in a workspace with a credential runs with the visitor's models", async () => {
    const calls: RunMissionOptions[] = [];
    const { loads } = await byokRun({ DELEGATE_BYOK: "1" }, usageThenFail(calls));
    expect(loads).toEqual([scope]);
    expect(calls[0]?.byok?.roles.worker[0]?.model).toBe("claude-opus-5-5");
  });

  it("ignores saved keys while the flag is off", async () => {
    const calls: RunMissionOptions[] = [];
    const { loads } = await byokRun({ NODE_ENV: "production" }, usageThenFail(calls));
    expect(loads).toEqual([]);
    expect(calls[0]?.byok).toBeUndefined();
  });

  it("a resumed run reloads credentials on the server", async () => {
    const calls: RunMissionOptions[] = [];
    const { loads } = await byokRun({ DELEGATE_BYOK: "1" }, usageThenFail(calls), []);
    expect(loads).toEqual([scope]);
    expect(calls[0]?.byok).toEqual(BYOK);
  });

  it("redacts echoed keys in fallback events", async () => {
    const { emitted } = await byokRun({ DELEGATE_BYOK: "1" }, usageThenFail([]));
    expect(JSON.stringify(emitted)).not.toContain(KEY);
    expect(JSON.stringify(emitted)).toContain("[redacted]");
  });

  it("settles the run's spend once at the end", async () => {
    const { settled } = await byokRun({ DELEGATE_BYOK: "1" }, usageThenFail([]));
    expect(settled).toEqual([{ runId: "run-1", microUsd: 1_200_000, tokens: 1200 }]);
  });

  it("fails the run with the reason instead of switching to free models", async () => {
    const calls: RunMissionOptions[] = [];
    const emitted: EventDraft[] = [];
    const runner = createRuntimeRunner({
      env: { DELEGATE_BYOK: "1" },
      flags: { byok: true },
      runMission: usageThenFail(calls),
      loadPrompts: loadRepoPrompts,
      byok: () =>
        Promise.resolve({
          unavailable: "Your OpenAI key has expired. Add it again in Settings → Models.",
        }),
    });
    const result = await runner({
      runId: "run-1",
      missionId: "company-xray",
      input: { url: "https://example.com/" },
      emit: (draft) => {
        emitted.push(draft);
        return Promise.resolve();
      },
      signal: new AbortController().signal,
      awaitPlanApproval,
      planApprover: { type: "guest", id: "g-1" },
      scope,
    });
    expect(result).toEqual({ status: "failed" });
    expect(calls).toEqual([]);
    expect(emitted).toEqual([
      {
        type: "run.failed",
        payload: {
          error: {
            code: "model_unavailable",
            message: "Your OpenAI key has expired. Add it again in Settings → Models.",
          },
        },
      },
    ]);
  });

  it("does not charge a fork again for the parent's copied steps", async () => {
    const copied = (seq: number, type: string, payload: unknown) =>
      ({
        runId: "run-1",
        seq,
        at: "2026-11-28T10:00:00.000Z",
        type,
        payload,
      }) as unknown as RunEvent;
    const usage = {
      inputTokens: 1000,
      outputTokens: 200,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      costMicroUsd: 900_000,
      provider: "anthropic",
      model: "claude-opus-5-5",
      role: "worker",
      ordering: "configured",
      ownKey: true,
    };
    const seed = [
      copied(1, "run.created", {
        forkedFrom: {
          runId: "p",
          stepId: "s",
          parentSeq: 9,
          seededThrough: 3,
          objectiveEdited: false,
        },
      }),
      copied(2, "usage.updated", usage),
      copied(3, "usage.updated", usage),
    ];
    const { settled } = await byokRun({ DELEGATE_BYOK: "1" }, usageThenFail([]), seed);
    expect(settled).toEqual([{ runId: "run-1", microUsd: 1_200_000, tokens: 1200 }]);
  });

  it("settles own-key spend reported outside the event log, such as reflection", async () => {
    const reporting = async (options: RunMissionOptions): Promise<RunMissionResult> => {
      await usageThenFail([])(options);
      options.onOwnKeyUsage?.({ microUsd: 50_000, tokens: 300 });
      return { status: "completed" };
    };
    const { settled } = await byokRun({ DELEGATE_BYOK: "1" }, reporting);
    expect(settled).toEqual([{ runId: "run-1", microUsd: 1_250_000, tokens: 1500 }]);
  });

  const usageThenThrow = async (options: RunMissionOptions): Promise<RunMissionResult> => {
    await usageThenFail([])(options);
    throw new Error("worker crashed");
  };

  it("settles the spend of a run whose mission throws, then rethrows", async () => {
    const settled: unknown[] = [];
    const runner = createRuntimeRunner({
      env: { DELEGATE_BYOK: "1" },
      flags: { byok: true },
      runMission: usageThenThrow,
      resumeMission: async (options) => {
        await usageThenThrow({ ...options, missionId: "company-xray", input: {} });
        return { status: "completed", resumed: true, skippedSteps: [], rerunSteps: [] };
      },
      loadPrompts: loadRepoPrompts,
      byok: () => Promise.resolve(BYOK),
      settleSpend: (_scope, spend) => {
        settled.push(spend);
        return Promise.resolve();
      },
    });
    const start = (resumeFrom?: readonly RunEvent[]) =>
      runner({
        runId: "run-1",
        missionId: "company-xray",
        input: { url: "https://example.com/" },
        emit: () => Promise.resolve(),
        signal: new AbortController().signal,
        awaitPlanApproval,
        planApprover: { type: "guest", id: "g-1" },
        scope,
        ...(resumeFrom === undefined ? {} : { resumeFrom }),
      });
    await expect(start()).rejects.toThrow("worker crashed");
    await expect(start([])).rejects.toThrow("worker crashed");
    expect(settled).toEqual([
      { runId: "run-1", microUsd: 1_200_000, tokens: 1200 },
      { runId: "run-1", microUsd: 1_200_000, tokens: 1200 },
    ]);
  });

  it("settles the run's total so far at every slice end, a yield included", async () => {
    const yielding = async (options: RunMissionOptions): Promise<RunMissionResult> => {
      await usageThenFail([])(options);
      return { status: "yielded" };
    };
    const first = await byokRun({ DELEGATE_BYOK: "1" }, yielding);
    expect(first.result).toEqual({ status: "yielded" });
    expect(first.settled).toEqual([{ runId: "run-1", microUsd: 1_200_000, tokens: 1200 }]);
    const logged = first.emitted.map(
      (draft, index) =>
        ({
          runId: "run-1",
          seq: index + 1,
          at: "2026-11-28T10:00:00.000Z",
          ...draft,
        }) as unknown as RunEvent,
    );
    const second = await byokRun({ DELEGATE_BYOK: "1" }, usageThenFail([]), logged);
    expect(second.settled).toEqual([{ runId: "run-1", microUsd: 2_400_000, tokens: 2400 }]);
  });

  it("refuses to start a run once this month's own-model spend limit is reached", async () => {
    const calls: RunMissionOptions[] = [];
    const spent: RunByok = { ...BYOK, caps: { ...BYOK.caps, monthRemainingMicroUsd: 0 } };
    for (const resumeFrom of [undefined, []]) {
      const { result, emitted, settled } = await byokRun(
        { DELEGATE_BYOK: "1" },
        usageThenFail(calls),
        resumeFrom,
        { byok: true },
        spent,
      );
      expect(result).toEqual({ status: "failed" });
      expect(settled).toEqual([]);
      expect(emitted).toEqual([
        {
          type: "run.failed",
          payload: {
            error: {
              code: "spend_limit_reached",
              message:
                "This month's spend limit for your own models is reached. Raise it in Settings → Models or switch to the free models.",
            },
          },
        },
      ]);
    }
    expect(calls).toEqual([]);
  });

  it("passes the health snapshot to the mission once per run, and none when it has none", async () => {
    const snapshot = snapshotFromRows([], Date.parse("2026-11-28T12:00:00Z"));
    const loads: number[] = [];
    const runWith = async (value: typeof snapshot | undefined) => {
      const { calls, runMission } = capture();
      const runner = createRuntimeRunner({
        env: { NODE_ENV: "production" },
        runMission,
        loadPrompts: loadRepoPrompts,
        health: () => {
          loads.push(1);
          return Promise.resolve(value);
        },
      });
      await runner({
        runId: "run-1",
        missionId: "company-xray",
        input: { url: "https://example.com/" },
        emit: () => Promise.resolve(),
        signal: new AbortController().signal,
        awaitPlanApproval,
        planApprover: { type: "guest", id: "g-1" },
      });
      return calls[0];
    };
    expect((await runWith(snapshot))?.health).toBe(snapshot);
    expect(await runWith(undefined)).not.toHaveProperty("health");
    expect(loads).toHaveLength(2);
  });

  it("a failing health load never fails the run", async () => {
    const { calls, runMission } = capture();
    const runner = createRuntimeRunner({
      env: { NODE_ENV: "production" },
      runMission,
      loadPrompts: loadRepoPrompts,
      health: () => Promise.reject(new Error("db down")),
    });
    const result = await runner({
      runId: "run-1",
      missionId: "company-xray",
      input: { url: "https://example.com/" },
      emit: () => Promise.resolve(),
      signal: new AbortController().signal,
      awaitPlanApproval,
      planApprover: { type: "guest", id: "g-1" },
    });
    expect(result).toEqual({ status: "completed" });
    expect(calls[0]).not.toHaveProperty("health");
  });
});
