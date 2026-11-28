import { TEST_MODELS_CONFIG } from "@delegate/runtime/testing";
import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { phoneWidthProblems } from "@/components/control/phone-markup";
import { summariseHealth, type HealthSummary, type StatusRow } from "@/lib/health/summary";

import { RoleStatusList } from "./role-status";

const NOW = Date.parse("2026-11-28T12:00:00Z");
const KEY_SHAPES = /sk-|nvapi-|gsk_|csk-|AIza/;

function row(
  model: string,
  ok: boolean,
  minutesAgo: number,
  detail: string | null = null,
): StatusRow {
  return {
    provider: "fake",
    model,
    kind: "text",
    ok,
    failure: ok ? null : "client_error",
    detail,
    probedAt: new Date(NOW - minutesAgo * 60_000).toISOString(),
  };
}

function summaryWithDetail(detail: string): HealthSummary {
  return summariseHealth(
    [row("fake-worker", true, 20), row("fake-worker", false, 5, detail)],
    TEST_MODELS_CONFIG,
    NOW,
  );
}

describe("RoleStatusList", () => {
  it("status page never renders a key-shaped string", () => {
    const html = renderToString(
      <RoleStatusList summary={summaryWithDetail("401 Incorrect API key provided: [redacted]")} />,
    );
    expect(html).not.toMatch(KEY_SHAPES);
  });

  it("status page leaves out provider error text even when a stored detail echoes a key", () => {
    const summary = summaryWithDetail("401 bad key");
    const worker = summary.roles.find((role) => role.role === "worker");
    if (worker?.lastFailure)
      worker.lastFailure.detail = ["401 key nvapi-", "AbC123xyz456"].join("");
    const html = renderToString(<RoleStatusList summary={summary} />);
    expect(html).not.toMatch(KEY_SHAPES);
    expect(html).not.toContain("401");
    expect(html).toContain("request refused");
  });

  it("status page names a probe cut off by its token limit plainly", () => {
    const html = renderToString(
      <RoleStatusList
        summary={summariseHealth(
          [{ ...row("fake-worker", false, 5), failure: "cut_off" }],
          TEST_MODELS_CONFIG,
          NOW,
        )}
      />,
    );
    expect(html).toContain("ran out of probe tokens");
  });

  it("status page shows No checks yet with an empty table", () => {
    expect(
      renderToString(<RoleStatusList summary={summariseHealth([], TEST_MODELS_CONFIG, NOW)} />),
    ).toContain("No checks yet");
  });

  it("status page states each role's measured rate with its sample size", () => {
    const html = renderToString(
      <RoleStatusList
        summary={summariseHealth(
          [row("fake-worker", true, 5), row("fake-worker", true, 6), row("fake-worker", false, 7)],
          TEST_MODELS_CONFIG,
          NOW,
        )}
      />,
    );
    expect(html).toContain("2 of 3 probes answered (67%)");
    expect(html).toContain("Last checked 5 min ago");
    expect(html).toContain("Worker");
    expect(html).not.toMatch(/always up|immaculate|guaranteed/i);
  });

  it("status page says so when no free model answered the last check", () => {
    const html = renderToString(
      <RoleStatusList
        summary={summariseHealth(
          [row("fake-planner", false, 3), row("fake-worker", false, 3), row("fake-fast", false, 3)],
          TEST_MODELS_CONFIG,
          NOW,
        )}
      />,
    );
    expect(html).toContain("No free model answered the last check");
  });

  it("status page greys stale results and labels their age", () => {
    const html = renderToString(
      <RoleStatusList
        summary={summariseHealth([row("fake-worker", true, 23 * 60)], TEST_MODELS_CONFIG, NOW)}
      />,
    );
    expect(html).toContain("Last checked 23 h ago");
    expect(html).toContain('data-stale="true"');
    expect(html).not.toContain("bg-success");
  });

  it("status page lists catalogue drift quietly under the roles", () => {
    const html = renderToString(
      <RoleStatusList
        summary={summariseHealth(
          [{ ...row("fake-fast", false, 4), kind: "catalogue", failure: "unavailable" }],
          TEST_MODELS_CONFIG,
          NOW,
        )}
      />,
    );
    expect(html).toContain("fake no longer lists fake-fast (used by fast)");
  });

  it("status page fits a phone with long model ids", () => {
    const long = "vendor-name/very-long-model-identifier-with-a-version-3.5-a12b";
    const summary = summariseHealth(
      [
        row("fake-worker", false, 5),
        { ...row("fake-fast", false, 4), kind: "catalogue", failure: "unavailable" },
      ],
      TEST_MODELS_CONFIG,
      NOW,
    );
    const worker = summary.roles.find((role) => role.role === "worker");
    if (worker?.lastFailure) worker.lastFailure.model = long;
    summary.drift = summary.drift.map((warning) => ({
      ...warning,
      message: `fake no longer lists ${long} (used by fast)`,
    }));
    const html = renderToString(<RoleStatusList summary={summary} />);
    expect(html).toContain(long);
    expect(phoneWidthProblems(html)).toEqual([]);
  });
});
