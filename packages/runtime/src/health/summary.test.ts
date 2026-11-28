import { describe, expect, it } from "vitest";

import { type ModelRole } from "../events";
import { parseModelsConfig } from "../models";
import { TEST_MODELS_CONFIG } from "../testing/fakes";
import { type ProbeFailure } from "./probe";
import {
  formatAgo,
  STATUS_STALE_AFTER_MS,
  summariseHealth,
  type HealthSummary,
  type StatusRow,
} from "./summary";

const NOW = Date.parse("2026-11-28T12:00:00Z");
const MODEL_OF: Record<ModelRole, string> = {
  planner: "fake-planner",
  worker: "fake-worker",
  fast: "fake-fast",
};

interface RowOptions {
  hoursAgo?: number;
  minutesAgo?: number;
  kind?: StatusRow["kind"];
  detail?: string | null;
  model?: string;
}

function at(options: RowOptions): string {
  const ago = (options.hoursAgo ?? 0) * 60 * 60_000 + (options.minutesAgo ?? 1) * 60_000;
  return new Date(NOW - ago).toISOString();
}

function okRow(role: ModelRole, options: RowOptions = {}): StatusRow {
  return {
    provider: "fake",
    model: options.model ?? MODEL_OF[role],
    kind: options.kind ?? "text",
    ok: true,
    failure: null,
    detail: null,
    probedAt: at(options),
  };
}

function failRow(
  role: ModelRole,
  failure: ProbeFailure = "unavailable",
  options: RowOptions = {},
): StatusRow {
  return {
    ...okRow(role, options),
    ok: false,
    failure,
    detail: options.detail ?? "HTTP 503: busy",
  };
}

function role(summary: HealthSummary, name: ModelRole) {
  const found = summary.roles.find((candidate) => candidate.role === name);
  if (found === undefined) throw new Error(name);
  return found;
}

describe("summariseHealth", () => {
  it("summariseHealth computes availability per role from text and tool probes", () => {
    const s = summariseHealth(
      [okRow("worker"), okRow("worker"), failRow("worker", "unavailable")],
      TEST_MODELS_CONFIG,
      NOW,
    );
    expect(s.roles.find((r) => r.role === "worker")).toMatchObject({
      probes: 3,
      okProbes: 2,
      availability: 2 / 3,
    });
  });

  it("summariseHealth marks results older than 2 hours as stale", () => {
    const s = summariseHealth([okRow("worker", { hoursAgo: 3 })], TEST_MODELS_CONFIG, NOW);
    expect(s.roles.find((r) => r.role === "worker")).toMatchObject({
      stale: true,
      checkedAgo: "3 h ago",
    });
    expect(STATUS_STALE_AFTER_MS).toBe(2 * 60 * 60_000);
  });

  it("summariseHealth keeps a role checked within 2 hours fresh", () => {
    const s = summariseHealth([okRow("worker", { minutesAgo: 12 })], TEST_MODELS_CONFIG, NOW);
    expect(role(s, "worker")).toMatchObject({ stale: false, checkedAgo: "12 min ago" });
    expect(s).toMatchObject({ stale: false, checkedAgo: "12 min ago" });
  });

  it("summariseHealth reports a total outage", () => {
    expect(
      summariseHealth(
        [failRow("planner"), failRow("worker"), failRow("fast")],
        TEST_MODELS_CONFIG,
        NOW,
      ).totalOutage,
    ).toBe(true);
  });

  it("summariseHealth is not a total outage when one model answered its latest check", () => {
    const s = summariseHealth(
      [failRow("planner"), failRow("worker"), okRow("fast", { minutesAgo: 30 })],
      TEST_MODELS_CONFIG,
      NOW,
    );
    expect(s.totalOutage).toBe(false);
  });

  it("summariseHealth judges each model by its latest check only", () => {
    const s = summariseHealth(
      [okRow("worker", { minutesAgo: 90 }), failRow("worker", "timeout", { minutesAgo: 5 })],
      TEST_MODELS_CONFIG,
      NOW,
    );
    expect(s.totalOutage).toBe(true);
  });

  it("summariseHealth with no rows says nothing was checked and is not an outage", () => {
    const s = summariseHealth([], TEST_MODELS_CONFIG, NOW);
    expect(s).toMatchObject({
      lastCheckedAt: null,
      checkedAgo: "never",
      stale: true,
      totalOutage: false,
      drift: [],
    });
    expect(s.roles.map((r) => r.role)).toEqual(["planner", "worker", "fast"]);
    expect(role(s, "planner")).toEqual({
      role: "planner",
      entries: 0,
      probes: 0,
      okProbes: 0,
      availability: null,
      lastOkAt: null,
      lastFailure: null,
      stale: true,
      checkedAgo: "never",
    });
  });

  it("summariseHealth reports the newest failure with a redacted detail", () => {
    const key = ["nvapi-", "AbC123xyz456DEF789"].join("");
    const s = summariseHealth(
      [
        failRow("worker", "rate_limited", { minutesAgo: 40 }),
        failRow("worker", "client_error", { minutesAgo: 10, detail: `401 bad key ${key}` }),
        okRow("worker", { minutesAgo: 20 }),
      ],
      TEST_MODELS_CONFIG,
      NOW,
    );
    const worker = role(s, "worker");
    expect(worker.lastFailure).toMatchObject({
      model: "fake-worker",
      failure: "client_error",
      at: at({ minutesAgo: 10 }),
    });
    expect(worker.lastFailure?.detail).not.toContain(key);
    expect(worker.lastOkAt).toBe(at({ minutesAgo: 20 }));
    expect(s.lastCheckedAt).toBe(at({ minutesAgo: 10 }));
  });

  it("summariseHealth counts a model in every role that uses it", () => {
    const shared = parseModelsConfig({
      ...TEST_MODELS_CONFIG,
      roles: {
        planner: [{ provider: "fake", model: "m", contextWindow: 32_000, supportsTools: true }],
        worker: [{ provider: "fake", model: "m", contextWindow: 32_000, supportsTools: true }],
        fast: [],
      },
    });
    const s = summariseHealth([okRow("planner", { model: "m" })], shared, NOW);
    expect(role(s, "planner")).toMatchObject({ entries: 1, probes: 1 });
    expect(role(s, "worker")).toMatchObject({ entries: 1, probes: 1 });
    expect(role(s, "fast")).toMatchObject({ entries: 0, probes: 0 });
  });

  it("summariseHealth leaves offline-only models out of a role's availability and outage", () => {
    const withOffline = parseModelsConfig({
      ...TEST_MODELS_CONFIG,
      roles: {
        planner: [
          {
            provider: "fake",
            model: "slow",
            contextWindow: 32_000,
            supportsTools: true,
            interactive: false,
          },
          { provider: "fake", model: "fake-planner", contextWindow: 32_000, supportsTools: true },
        ],
        worker: [{ provider: "fake", model: "slow", contextWindow: 32_000, supportsTools: true }],
        fast: [],
      },
    });
    const s = summariseHealth(
      [
        failRow("planner", "timeout", { model: "slow", minutesAgo: 2 }),
        failRow("planner", "timeout", { model: "slow", minutesAgo: 3 }),
        okRow("planner", { minutesAgo: 2 }),
      ],
      withOffline,
      NOW,
    );
    expect(role(s, "planner")).toMatchObject({
      entries: 1,
      probes: 1,
      okProbes: 1,
      availability: 1,
      lastFailure: null,
    });
    expect(role(s, "worker")).toMatchObject({ entries: 1, probes: 2, okProbes: 0 });
    expect(s.totalOutage).toBe(false);
  });

  it("summariseHealth ignores rows for models no longer configured and rows older than a day", () => {
    const s = summariseHealth(
      [okRow("worker", { model: "retired" }), okRow("worker", { hoursAgo: 25 })],
      TEST_MODELS_CONFIG,
      NOW,
    );
    expect(role(s, "worker").probes).toBe(0);
    expect(s.lastCheckedAt).toBeNull();
  });

  it("summariseHealth turns the latest failing catalogue row into a drift warning", () => {
    const s = summariseHealth(
      [
        failRow("worker", "unavailable", { kind: "catalogue", minutesAgo: 5 }),
        okRow("planner", { kind: "catalogue", minutesAgo: 5 }),
        failRow("fast", "unavailable", { kind: "catalogue", minutesAgo: 30 }),
        okRow("fast", { kind: "catalogue", minutesAgo: 5 }),
      ],
      TEST_MODELS_CONFIG,
      NOW,
    );
    expect(s.drift).toEqual([
      {
        provider: "fake",
        model: "fake-worker",
        roles: ["worker"],
        message: "fake no longer lists fake-worker (used by worker)",
      },
    ]);
    expect(s.roles.every((r) => r.probes === 0)).toBe(true);
    expect(s.lastCheckedAt).toBeNull();
  });
});

describe("formatAgo", () => {
  it("formats an age in minutes under an hour and in hours after", () => {
    expect(formatAgo(20_000)).toBe("just now");
    expect(formatAgo(12 * 60_000)).toBe("12 min ago");
    expect(formatAgo(3 * 60 * 60_000 + 59 * 60_000)).toBe("3 h ago");
    expect(formatAgo(23 * 60 * 60_000)).toBe("23 h ago");
  });
});
