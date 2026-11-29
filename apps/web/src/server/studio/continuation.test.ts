import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

import { STUDIO_BUDGETS } from "@delegate/studio";
import { afterEach, describe, expect, it, vi } from "vitest";

import { STUDIO } from "@/flags";

const queue = vi.hoisted(() => ({ loads: 0, sent: [] as unknown[][] }));

vi.mock("@vercel/queue", () => {
  queue.loads += 1;
  return {
    send: (...args: unknown[]) => {
      queue.sent.push(args);
      return Promise.resolve({ messageId: "m-1" });
    },
    handleCallback: () => () => Promise.resolve(Response.json({ status: "success" })),
  };
});

import {
  CONTINUATION_BUSY_RETRIES,
  CONTINUATION_DELAY_SECONDS,
  CONTINUATION_RETENTION_SECONDS,
  CONTINUATION_TOPIC,
  ContinuationMessageSchema,
  continuationDriverName,
  continuationKey,
  type ContinueOutcome,
  QUEUE_DRIVER,
  queueDriver,
  READ_TRIGGERED_DRIVER,
  studioContinuation,
  TIMER_DRIVER,
  timerDriver,
} from "./continuation";
import { FLOWS_TOPIC } from "../flows/queue";
import { STUDIO_OFF, STUDIO_ON } from "./testing";

const RUN = "11111111-1111-4111-8111-111111111111";
const ALL_ON = Object.fromEntries(Object.keys(STUDIO).map((key) => [key, true])) as typeof STUDIO;
const ON_VERCEL = { NODE_ENV: "production", VERCEL: "1" };

afterEach(() => {
  queue.sent.length = 0;
});

function manualTimers() {
  const queued: { run: () => void; ms: number }[] = [];
  return {
    queued,
    setTimer: (run: () => void, ms: number) => {
      queued.push({ run, ms });
    },
    async flush() {
      while (queued.length > 0) {
        queued.shift()?.run();
        await new Promise((resolve) => setImmediate(resolve));
      }
    },
  };
}

describe("choosing the continuation driver", () => {
  it("keeps read-triggered resume while STUDIO.queueContinuation is off", () => {
    expect(continuationDriverName(STUDIO_OFF)).toBe(READ_TRIGGERED_DRIVER);
    expect(continuationDriverName(ON_VERCEL)).toBe(
      STUDIO.queueContinuation ? QUEUE_DRIVER : READ_TRIGGERED_DRIVER,
    );
    expect(continuationDriverName(ON_VERCEL, { ...ALL_ON, queueContinuation: false })).toBe(
      READ_TRIGGERED_DRIVER,
    );
    expect(studioContinuation(STUDIO_OFF).name).toBe(READ_TRIGGERED_DRIVER);
  });

  it("uses the queue only on a Vercel deployment, and an in-process timer everywhere else", () => {
    expect(continuationDriverName(ON_VERCEL, ALL_ON)).toBe(QUEUE_DRIVER);
    expect(continuationDriverName({ NODE_ENV: "production" }, ALL_ON)).toBe(TIMER_DRIVER);
    expect(continuationDriverName({ NODE_ENV: "development", VERCEL: "1" }, ALL_ON)).toBe(
      TIMER_DRIVER,
    );
    expect(continuationDriverName(STUDIO_ON)).toBe(TIMER_DRIVER);
    expect(studioContinuation(STUDIO_ON)).toBe(studioContinuation(STUDIO_ON));
  });

  it("runs no queue code and imports no queue module while the flag is off", async () => {
    const driver = studioContinuation(STUDIO_OFF);
    expect(await driver.enqueue({ runId: RUN, reason: "yield", attempt: 1 })).toEqual({
      accepted: false,
    });
    await import("./continuation-api");
    expect(queue.loads).toBe(0);
    expect(queue.sent).toEqual([]);
  });

  it("loads the queue module only when a message is sent", () => {
    const source = readFileSync(path.join(import.meta.dirname, "continuation.ts"), "utf8");
    const api = readFileSync(path.join(import.meta.dirname, "continuation-api.ts"), "utf8");
    for (const text of [source, api]) {
      expect(text).not.toMatch(/^import[^;]*from "@vercel\/queue"/m);
      expect(text).toContain('await import("@vercel/queue")');
    }
  });
});

describe("the continuation message", () => {
  it("carries a run id, a reason and an attempt, and nothing else", () => {
    expect(ContinuationMessageSchema.parse({ runId: RUN, reason: "yield", attempt: 2 })).toEqual({
      runId: RUN,
      reason: "yield",
      attempt: 2,
    });
    for (const extra of [
      { workspaceId: RUN },
      { userId: RUN },
      { createdBy: RUN },
      { mission: "studio" },
      { notBefore: "2026-11-26T00:00:00Z" },
    ])
      expect(
        ContinuationMessageSchema.safeParse({ runId: RUN, reason: "yield", attempt: 1, ...extra })
          .success,
        JSON.stringify(extra),
      ).toBe(false);
    for (const bad of [
      { runId: "not-a-uuid", reason: "yield", attempt: 1 },
      { runId: RUN, reason: "because", attempt: 1 },
      { runId: RUN, reason: "yield", attempt: 0 },
      { runId: RUN, reason: "yield", attempt: 1.5 },
      { runId: RUN, reason: "yield" },
      [RUN],
      null,
    ])
      expect(ContinuationMessageSchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
  });

  it("is keyed by the run and its yield count, so one yield is one message", () => {
    expect(continuationKey({ runId: RUN, reason: "yield", attempt: 3 })).toBe(
      `studio-continue:${RUN}:3`,
    );
    expect(continuationKey({ runId: RUN, reason: "yield", attempt: 3 }).length).toBeLessThan(256);
  });
});

describe("the queue driver", () => {
  it("sends one delayed message with an idempotency key and no workspace or user", async () => {
    const driver = studioContinuation(ON_VERCEL, ALL_ON);
    expect(driver.name).toBe(QUEUE_DRIVER);
    expect(
      await driver.enqueue({
        runId: RUN,
        reason: "yield",
        attempt: 2,
        notBefore: new Date(Date.now() - 1_000),
      }),
    ).toEqual({ accepted: true });
    expect(queue.sent).toEqual([
      [
        CONTINUATION_TOPIC,
        { runId: RUN, reason: "yield", attempt: 2 },
        {
          delaySeconds: CONTINUATION_DELAY_SECONDS,
          idempotencyKey: `studio-continue:${RUN}:2`,
          retentionSeconds: CONTINUATION_RETENTION_SECONDS,
        },
      ],
    ]);
  });

  it("honours a later start within the message retention", async () => {
    const sent: unknown[][] = [];
    const driver = queueDriver(() =>
      Promise.resolve((...args: unknown[]) => {
        sent.push(args);
        return Promise.resolve();
      }),
    );
    await driver.enqueue({
      runId: RUN,
      reason: "stalled",
      attempt: 1,
      notBefore: new Date(Date.now() + 10 * 86_400_000),
    });
    expect(sent[0]?.[2]).toMatchObject({ delaySeconds: CONTINUATION_RETENTION_SECONDS - 60 });
  });

  it("lets a failed send surface to the caller, which logs it", async () => {
    const driver = queueDriver(() => Promise.reject(new Error("UnauthorizedError")));
    await expect(driver.enqueue({ runId: RUN, reason: "yield", attempt: 1 })).rejects.toThrow();
  });
});

describe("the in-process timer driver", () => {
  it("wakes the run once per yield after the delay", async () => {
    const timers = manualTimers();
    const woken: unknown[] = [];
    const driver = timerDriver({
      wake: (message) => {
        woken.push(message);
        return Promise.resolve("continued");
      },
      delayMs: 50,
      setTimer: timers.setTimer,
    });
    expect(await driver.enqueue({ runId: RUN, reason: "yield", attempt: 1 })).toEqual({
      accepted: true,
    });
    expect(await driver.enqueue({ runId: RUN, reason: "yield", attempt: 1 })).toEqual({
      accepted: false,
    });
    expect(timers.queued.map((timer) => timer.ms)).toEqual([50]);
    await timers.flush();
    expect(woken).toEqual([{ runId: RUN, reason: "yield", attempt: 1 }]);
    expect(await driver.enqueue({ runId: RUN, reason: "yield", attempt: 2 })).toEqual({
      accepted: true,
    });
  });

  it("tries again while the run is still held, then leaves it to the next read or the sweep", async () => {
    const timers = manualTimers();
    let calls = 0;
    const driver = timerDriver({
      wake: () => {
        calls += 1;
        return Promise.resolve<ContinueOutcome>("busy");
      },
      delayMs: 10,
      setTimer: timers.setTimer,
    });
    await driver.enqueue({ runId: RUN, reason: "yield", attempt: 1 });
    await timers.flush();
    expect(calls).toBe(CONTINUATION_BUSY_RETRIES + 1);
    expect(await driver.enqueue({ runId: RUN, reason: "yield", attempt: 1 })).toEqual({
      accepted: true,
    });
  });

  it("logs a failed wake-up without its message and accepts the next one", async () => {
    const timers = manualTimers();
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const driver = timerDriver({
      wake: () => Promise.reject(new TypeError("secret detail")),
      setTimer: timers.setTimer,
    });
    await driver.enqueue({ runId: RUN, reason: "yield", attempt: 1 });
    await timers.flush();
    expect(errors).toHaveBeenCalledWith("studio continuation failed", RUN, "TypeError");
    expect(JSON.stringify(errors.mock.calls)).not.toContain("secret detail");
    errors.mockRestore();
    expect(await driver.enqueue({ runId: RUN, reason: "yield", attempt: 1 })).toEqual({
      accepted: true,
    });
  });

  it("refuses a request that is not a continuation", async () => {
    const driver = timerDriver({ wake: () => Promise.resolve("continued") });
    await expect(driver.enqueue({ runId: "nope", reason: "yield", attempt: 1 })).rejects.toThrow();
  });
});

describe("apps/web/vercel.json", () => {
  const webRoot = path.join(import.meta.dirname, "..", "..", "..");
  const config = JSON.parse(readFileSync(path.join(webRoot, "vercel.json"), "utf8")) as {
    crons: { path: string; schedule: string }[];
    functions: Record<string, { experimentalTriggers: Record<string, unknown>[] }>;
  };

  it("has two crons, each once a day: the sweep and the free-tier health check", () => {
    expect(config.crons.map((cron) => cron.path)).toEqual([
      "/api/internal/studio/sweep",
      "/api/internal/models/health",
    ]);
    for (const cron of config.crons) {
      expect(
        existsSync(path.join(webRoot, "src", "app", ...cron.path.slice(1).split("/"), "route.ts")),
        cron.path,
      ).toBe(true);
      const fields = cron.schedule.split(" ");
      expect(fields).toHaveLength(5);
      const [minute, hour, ...rest] = fields;
      expect(minute).toMatch(/^([0-9]|[1-5][0-9])$/);
      expect(hour).toMatch(/^([0-9]|1[0-9]|2[0-3])$/);
      expect(rest).toEqual(["*", "*", "*"]);
    }
  });

  it("makes the continue route a private queue consumer of the continuation topic", () => {
    const entries = Object.entries(config.functions);
    expect(entries.map(([file]) => file).sort()).toEqual([
      "src/app/api/internal/flows/continue/route.ts",
      "src/app/api/internal/studio/continue/route.ts",
    ]);
    const topics: Record<string, string> = {
      "src/app/api/internal/flows/continue/route.ts": FLOWS_TOPIC,
      "src/app/api/internal/studio/continue/route.ts": CONTINUATION_TOPIC,
    };
    for (const [file, settings] of entries) {
      expect(existsSync(path.join(webRoot, file))).toBe(true);
      expect(settings.experimentalTriggers).toEqual([
        expect.objectContaining({ type: "queue/v2beta", topic: topics[file] }),
      ]);
    }
  });
});

describe("who decides what a slice does", () => {
  it("leaves the yield cap and the late wake-up rule to the mission", () => {
    expect(STUDIO_BUDGETS.maxYields).toBeGreaterThan(0);
    for (const file of [
      "continuation.ts",
      "continuation-api.ts",
      "../durable.ts",
      "../execute-run.ts",
      "../../lib/runs/resume.ts",
    ]) {
      const text = readFileSync(path.join(import.meta.dirname, file), "utf8");
      expect(text, file).not.toMatch(/sliceDecision|maxYields|finalSliceAfterIdleMs|sliceMs/);
    }
  });
});
