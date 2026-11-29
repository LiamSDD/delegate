import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { emptyUsageReport, type UsageReport } from "@/server/usage/report";

import { visibleSettingsPages } from "./settings-frame";
import { formatDuration, UsageView } from "./usage-view";

vi.mock("next/navigation", () => ({
  usePathname: () => "/settings/usage",
  useRouter: () => ({ push: () => undefined, refresh: () => undefined }),
}));

const now = new Date("2026-11-29T12:00:00Z");

function report(): UsageReport {
  const base = emptyUsageReport(30, now);
  const metrics = {
    runs: 3,
    modelCalls: 12,
    inputTokens: 40_000,
    outputTokens: 6_000,
    estimatedCalls: 2,
    fallbacks: 1,
    runTimeMs: 185_000,
  };
  return {
    ...base,
    totals: metrics,
    projects: [{ ...metrics, projectId: "p1", name: "Bakery site", kind: "site" }],
    missions: [],
    models: [
      {
        provider: "pollinations",
        model: "openai-fast",
        runs: 3,
        modelCalls: 12,
        inputTokens: 40_000,
        outputTokens: 6_000,
        estimatedCalls: 2,
        ownKeyCalls: 0,
        fallbacksFrom: 1,
      },
    ],
  };
}

describe("Usage page", () => {
  it("is listed among the Settings pages", () => {
    expect(visibleSettingsPages().map((page) => page.href)).toEqual(
      expect.arrayContaining(["/settings/usage", "/settings/notifications"]),
    );
  });

  it("shows totals, a project row and a model row, without prices", () => {
    const html = renderToStaticMarkup(<UsageView report={report()} hasWorkspace />);
    for (const text of ["Bakery site", "openai-fast", "Model calls", "Fallbacks", "3 min"])
      expect(html).toContain(text);
    expect(html).toContain("est.");
    expect(html).not.toMatch(/\$|USD|cost/i);
  });

  it("says what will appear when there is nothing to count", () => {
    const empty = renderToStaticMarkup(
      <UsageView report={emptyUsageReport(7, now)} hasWorkspace />,
    );
    expect(empty).toContain("No runs in the last 7 days");
    const none = renderToStaticMarkup(<UsageView report={null} hasWorkspace={false} />);
    expect(none).toContain("No workspace yet");
  });

  it("formats run time for people", () => {
    expect(formatDuration(42_000)).toBe("42 s");
    expect(formatDuration(185_000)).toBe("3 min");
    expect(formatDuration(3_600_000)).toBe("1 h");
    expect(formatDuration(5_520_000)).toBe("1 h 32 min");
  });
});
