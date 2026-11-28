import { STUDIO_COPY, type CheckResult, type VerificationReport } from "@delegate/studio";

import { checksLabel, type ChecksLabel } from "./labels";

const STATUS_ORDER: Record<CheckResult["status"], number> = {
  fail: 0,
  warn: 1,
  pass: 2,
  skipped: 3,
};

export const STATUS_LABELS: Record<CheckResult["status"], string> = {
  fail: "Open",
  warn: "Warning",
  pass: "Passed",
  skipped: "Skipped",
};

export interface ChecksView {
  label: ChecksLabel | null;
  gate: "pass" | "fail";
  round: number;
  staticResults: CheckResult[];
  browserResults: CheckResult[];
  browser: { reported: boolean; badge: string; body: string };
  hashes: { specHash: string; outputHash: string };
}

function ordered(results: readonly CheckResult[]): CheckResult[] {
  return results
    .map((result, index) => ({ result, index }))
    .sort(
      (a, b) => STATUS_ORDER[a.result.status] - STATUS_ORDER[b.result.status] || a.index - b.index,
    )
    .map(({ result }) => result);
}

export function checksView(report: VerificationReport | null): ChecksView | null {
  if (report === null) return null;
  const staticResults = report.results.filter((result) => result.tier === "static");
  return {
    label: checksLabel(report.summary),
    gate: report.gate,
    round: report.round,
    staticResults: ordered(staticResults),
    browserResults: ordered(report.results.filter((result) => result.tier === "browser")),
    browser: {
      reported: report.browser === "reported",
      badge: STUDIO_COPY.browserChecks.badge,
      body: STUDIO_COPY.browserChecks.body,
    },
    hashes: { specHash: report.specHash, outputHash: report.outputHash },
  };
}

export function measuredText(result: CheckResult): string | null {
  if (result.measured === undefined) return null;
  return typeof result.measured === "number"
    ? result.measured.toLocaleString("en-GB")
    : result.measured;
}

export function resultTarget(
  result: CheckResult,
): { pageId: string; blockId: string | null } | null {
  if (result.pageId === undefined) return null;
  return { pageId: result.pageId, blockId: result.blockId ?? null };
}
