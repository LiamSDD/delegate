import { describe, expect, test } from "vitest";

import { isYieldMarker } from "../../durable/yield";
import { parseRunEvent, type RunEvent, type RunEventDraft } from "../../events";
import { resumeMission, runMission } from "../../server";
import { createMemoryBuildQueue } from "./memory";
import {
  BUILD_BATCH_COPY,
  BUILD_BATCH_NOT_AVAILABLE,
  buildBatchDue,
  type BuildBatchMissionDeps,
  type BuildQueueEntry,
  type BuildChildStatus,
  type BuildStartResult,
} from "./run";
import {
  BUILD_BATCH_REPORT_KIND,
  BUILD_QUEUE_TTL_MS,
  BUILD_WAIT_TOOL,
  endedWithBuildWait,
  isBuildWaitMarker,
  BuildBatchInputSchema,
  foldBuildBatch,
  type BuildBatchInput,
} from "./schema";

const SOURCE = "11111111-1111-4111-8111-111111111111";
const RUN = "22222222-2222-4222-8222-222222222222";
const WORKSPACE = "33333333-3333-4333-8333-333333333333";
const START = Date.parse("2026-11-28T10:00:00Z");

function uuid(n: number): string {
  return `aaaaaaaa-aaaa-4aaa-8aaa-${String(n).padStart(12, "0")}`;
}

function items(n: number): BuildBatchInput {
  return {
    sourceRunId: SOURCE,
    items: Array.from({ length: n }, (_, i) => ({
      key: `opportunity-o${String(i + 1)}`,
      source: { kind: "opportunity" as const, runId: SOURCE, opportunityId: `o${String(i + 1)}` },
    })),
  };
}

interface Harness {
  clock: { now: number };
  log: RunEvent[];
  started: string[];
  queue: ReturnType<typeof createMemoryBuildQueue>;
  deps: BuildBatchMissionDeps;
}

function harness(options: {
  start?: (key: string, attempt: number, clock: { now: number }) => BuildStartResult | null;
  status?: (childRunId: string) => BuildChildStatus;
  concurrency?: number;
}): Harness {
  const clock = { now: START };
  const queue = createMemoryBuildQueue(() => clock.now);
  const started: string[] = [];
  const attempts = new Map<string, number>();
  const children = new Map<string, string>();
  const deps: BuildBatchMissionDeps = {
    queue,
    startBuild: (item) => {
      const attempt = (attempts.get(item.key) ?? 0) + 1;
      attempts.set(item.key, attempt);
      const outcome = options.start?.(item.key, attempt, clock) ?? null;
      if (outcome !== null) {
        if (!("refused" in outcome) && !("failed" in outcome)) {
          started.push(item.key);
          children.set(outcome.childRunId, item.key);
        }
        return Promise.resolve(outcome);
      }
      const childRunId = uuid(started.length + 1);
      started.push(item.key);
      children.set(childRunId, item.key);
      return Promise.resolve({
        childRunId,
        projectId: uuid(100 + started.length),
        templateId: "vite-react",
      });
    },
    childStatus: (childRunId) => Promise.resolve(options.status?.(childRunId) ?? "verified"),
    ...(options.concurrency === undefined ? {} : { concurrency: options.concurrency }),
  };
  return { clock, log: [], started, queue, deps };
}

function created(input: BuildBatchInput): RunEvent {
  return parseRunEvent({
    runId: RUN,
    seq: 0,
    at: new Date(START).toISOString(),
    type: "run.created",
    payload: {
      workspaceId: WORKSPACE,
      missionId: "build-batch",
      input,
      actor: { type: "guest", id: "u1" },
      budget: { maxTokens: 300_000, maxMicroUsd: 0 },
    },
  });
}

function recorder(h: Harness) {
  return (event: RunEventDraft) => {
    h.log.push(
      parseRunEvent({ ...event, seq: h.log.length, at: new Date(h.clock.now).toISOString() }),
    );
    return Promise.resolve();
  };
}

const common = (h: Harness) => ({
  runId: RUN,
  context: { audience: "public-demo" as const, classification: "public" as const },
  env: {},
  emit: recorder(h),
  now: () => new Date(h.clock.now),
  sleep: () => Promise.resolve(),
  workspaceId: WORKSPACE,
  buildBatch: h.deps,
});

async function runBatch(h: Harness, input: BuildBatchInput) {
  h.log.push(created(input));
  return runMission({ ...common(h), missionId: "build-batch", input });
}

async function resumeBatch(h: Harness) {
  return resumeMission({ ...common(h), events: [...h.log] });
}

const fold = (h: Harness) => foldBuildBatch(h.log);
const ofType = (h: Harness, type: RunEvent["type"]) => h.log.filter((event) => event.type === type);

describe("build-batch mission", () => {
  test("queues every item with positions 1..n", async () => {
    const h = harness({});
    const result = await runBatch(h, items(3));
    expect(result.status).toBe("completed");
    expect(fold(h).items.map((i) => i.position)).toEqual([1, 2, 3]);
    expect(ofType(h, "build.item.queued")).toHaveLength(3);
  });

  test("starts children in position order", async () => {
    const h = harness({});
    await runBatch(h, items(4));
    const started = ofType(h, "build.item.started").map(
      (event) => (event.payload as { key: string }).key,
    );
    expect(started).toEqual(items(4).items.map((item) => item.key));
    expect(fold(h).items.map((item) => item.childRunId)).toEqual([
      uuid(1),
      uuid(2),
      uuid(3),
      uuid(4),
    ]);
    expect(fold(h).items.every((item) => item.status === "verified")).toBe(true);
    const report = h.log.find((event) => event.type === "artifact.created");
    expect(report?.payload).toMatchObject({
      kind: BUILD_BATCH_REPORT_KIND,
      content: { counts: { verified: 4, partial: 0, failed: 0, expired: 0 } },
    });
  });

  test("records a policy decision before each child starts", async () => {
    const h = harness({});
    await runBatch(h, items(2));
    const decisions = h.log.filter(
      (event) =>
        event.type === "policy.decided" &&
        (event.payload as { tool: string }).tool === "build.start_child",
    );
    expect(decisions.map((event) => (event.payload as { decision: string }).decision)).toEqual([
      "allow",
      "allow",
    ]);
  });

  test("never runs more children at once than its concurrency, then yields", async () => {
    const h = harness({ status: () => "running", concurrency: 2 });
    const result = await runBatch(h, items(5));
    expect(result.status).toBe("yielded");
    expect(h.started).toHaveLength(2);
    expect(fold(h).items.map((item) => item.status)).toEqual([
      "started",
      "started",
      "queued",
      "queued",
      "queued",
    ]);
    expect(ofType(h, "run.failed")).toEqual([]);
  });

  test("a quota refusal queues instead of failing and a later invocation starts it", async () => {
    let calls = 0;
    const h = harness({
      start: (_key, _attempt, clock) => {
        calls += 1;
        return calls === 1
          ? {
              refused: {
                code: "guest_day",
                retryAt: new Date(clock.now + 3_600_000).toISOString(),
              },
            }
          : null;
      },
    });
    const first = await runBatch(h, items(3));
    expect(first.status).toBe("yielded");
    expect(fold(h).items.map((item) => item.status)).toEqual(["queued", "queued", "queued"]);
    const waiting = ofType(h, "agent.message").map(
      (event) => (event.payload as { text: string }).text,
    );
    expect(waiting).toContain(BUILD_BATCH_COPY.waiting(1));
    expect(waiting.join(" ")).not.toMatch(/guest/i);
    expect(ofType(h, "run.failed")).toEqual([]);

    h.clock.now += 3_600_000 + 1;
    const second = await resumeBatch(h);
    expect(second.status).toBe("completed");
    expect(fold(h).items.map((item) => item.status)).toEqual(["verified", "verified", "verified"]);
    expect(ofType(h, "build.item.queued")).toHaveLength(3);
  });

  test("a refusal holds every waiting item until its retry time, so nothing is due before it", async () => {
    const retry = START + 3_600_000;
    let refusing = true;
    const h = harness({
      start: () =>
        refusing ? { refused: { code: "quota", retryAt: new Date(retry).toISOString() } } : null,
    });
    expect((await runBatch(h, items(4))).status).toBe("yielded");
    expect(h.queue.entries().map((entry) => entry.nextAttemptAt.getTime())).toEqual(
      Array.from({ length: 4 }, () => retry),
    );
    for (const at of [START + 10_000, retry - 1])
      expect(buildBatchDue(h.queue.entries(), new Date(at), new Set())).toBe(false);
    expect(buildBatchDue(h.queue.entries(), new Date(retry), new Set())).toBe(true);
    refusing = false;
    h.clock.now = retry;
    await resumeBatch(h);
    expect(h.started.slice(0, 2)).toEqual(["opportunity-o1", "opportunity-o2"]);
  });

  test("settles expired after 24 hours queued", async () => {
    const h = harness({
      start: (_key, _attempt, clock) => ({
        refused: { code: "studio_month", retryAt: new Date(clock.now + 3_600_000).toISOString() },
      }),
    });
    expect((await runBatch(h, items(2))).status).toBe("yielded");

    h.clock.now += BUILD_QUEUE_TTL_MS - 60_000;
    expect((await resumeBatch(h)).status).toBe("yielded");
    expect(fold(h).items.map((item) => item.status)).toEqual(["queued", "queued"]);

    h.clock.now = START + BUILD_QUEUE_TTL_MS + 1;
    const last = await resumeBatch(h);
    expect(last.status).toBe("completed");
    expect(fold(h).items.map((item) => item.status)).toEqual(["expired", "expired"]);
    expect(h.queue.entries().map((entry) => entry.status)).toEqual(["expired", "expired"]);
    expect(h.started).toEqual([]);
  });

  test("settles each child with its own outcome", async () => {
    const outcomes: Record<string, BuildChildStatus> = {
      [uuid(1)]: "verified",
      [uuid(2)]: "partial",
      [uuid(3)]: "failed",
    };
    const h = harness({ status: (id) => outcomes[id] ?? "running" });
    await runBatch(h, items(3));
    expect(fold(h).items.map((item) => item.status)).toEqual(["verified", "partial", "failed"]);
    expect(h.log.at(-1)?.type).toBe("run.completed");
  });

  test("a wait is marked as a build wait, not as a time-limit hand-off", async () => {
    const h = harness({ status: () => "running" });
    expect((await runBatch(h, items(1))).status).toBe("yielded");
    const last = h.log.at(-1);
    expect(last !== undefined && isBuildWaitMarker(last)).toBe(true);
    expect(endedWithBuildWait(h.log)).toBe(true);
    expect(last !== undefined && isYieldMarker(last)).toBe(false);
    expect(last?.payload).toMatchObject({ tool: BUILD_WAIT_TOOL, policyId: "build-batch" });
  });

  test("an item that can no longer be built settles failed without blocking the rest", async () => {
    const h = harness({
      start: (key) =>
        key === "opportunity-o1"
          ? { failed: { code: "source_gone", message: "This suggestion is no longer in the run." } }
          : null,
    });
    expect((await runBatch(h, items(2))).status).toBe("completed");
    expect(fold(h).items.map((item) => item.status)).toEqual(["failed", "verified"]);
  });

  test("rejects 9 items", async () => {
    expect(BuildBatchInputSchema.safeParse(items(8)).success).toBe(true);
    expect(BuildBatchInputSchema.safeParse(items(9)).success).toBe(false);
    const h = harness({});
    const result = await runMission({ ...common(h), missionId: "build-batch", input: items(9) });
    expect(result.status).toBe("failed");
    expect(h.log.at(-1)?.payload).toMatchObject({ error: { code: "invalid_input" } });
  });

  test("refuses duplicate keys and items from another run", () => {
    const twice = items(2);
    const [first] = twice.items;
    if (first === undefined) throw new Error("no item");
    expect(BuildBatchInputSchema.safeParse({ ...twice, items: [first, first] }).success).toBe(
      false,
    );
    expect(
      BuildBatchInputSchema.safeParse({
        sourceRunId: SOURCE,
        items: [{ ...first, source: { ...first.source, runId: RUN } }],
      }).success,
    ).toBe(false);
  });

  test("fails honestly when the build dependencies are missing", async () => {
    const h = harness({});
    const { buildBatch: _unused, ...rest } = common(h);
    const result = await runMission({ ...rest, missionId: "build-batch", input: items(1) });
    expect(result.status).toBe("failed");
    expect(h.log.at(-1)?.payload).toMatchObject({ error: BUILD_BATCH_NOT_AVAILABLE });
  });
});

describe("foldBuildBatch", () => {
  test("refuses a start before the item is queued and a second settle", () => {
    const started = {
      type: "build.item.started" as const,
      payload: {
        key: "a",
        childRunId: uuid(1),
        projectId: uuid(2),
        templateId: "vite-react" as const,
      },
    };
    expect(() => foldBuildBatch([started])).toThrow(/not queued/);
    const queued = { type: "build.item.queued" as const, payload: { key: "a", position: 1 } };
    const settled = {
      type: "build.item.settled" as const,
      payload: { key: "a", status: "verified" as const, childRunId: uuid(1) },
    };
    expect(foldBuildBatch([queued, started, settled]).items[0]?.status).toBe("verified");
    expect(() => foldBuildBatch([queued, started, settled, settled])).toThrow(/not open/);
  });
});

describe("buildBatchDue", () => {
  const now = new Date("2026-11-28T12:00:00.000Z");
  const entry = (overrides: Partial<BuildQueueEntry>): BuildQueueEntry => ({
    key: "opportunity-o1",
    position: 1,
    status: "queued",
    childRunId: null,
    attempts: 1,
    nextAttemptAt: new Date(now.getTime() + 3_600_000),
    createdAt: new Date(now.getTime() - 60_000),
    ...overrides,
  });
  const none: ReadonlySet<string> = new Set();

  test("nothing is due while every item waits for a later slot", () => {
    expect(
      buildBatchDue([entry({}), entry({ key: "opportunity-o2", position: 2 })], now, none),
    ).toBe(false);
  });

  test("a waiting item is due at its next attempt, unless both build slots are taken", () => {
    const ready = entry({ nextAttemptAt: now });
    expect(buildBatchDue([ready], now, none)).toBe(true);
    const running = [1, 2].map((index) =>
      entry({
        key: `opportunity-r${String(index)}`,
        status: "started",
        childRunId: `c${String(index)}`,
      }),
    );
    expect(buildBatchDue([...running, ready], now, none)).toBe(false);
    expect(buildBatchDue([...running, ready], now, new Set(["c1"]))).toBe(true);
  });

  test("an item queued for a day is due so it can expire", () => {
    expect(
      buildBatchDue(
        [entry({ createdAt: new Date(now.getTime() - BUILD_QUEUE_TTL_MS) })],
        now,
        none,
      ),
    ).toBe(true);
  });

  test("an empty or fully settled queue is due so the batch can finish", () => {
    expect(buildBatchDue([], now, none)).toBe(true);
    expect(buildBatchDue([entry({ status: "verified" })], now, none)).toBe(true);
  });
});
