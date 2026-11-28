import { STUDIO_COPY } from "@delegate/studio";
import { describe, expect, it } from "vitest";

import { checksView, measuredText, resultTarget } from "./checks-view";
import { CSV_PROBLEM_MESSAGES, datasetName, previewCsv, splitCsv } from "./csv";
import {
  checksLabel,
  expiryLabel,
  fillSummary,
  formatBytes,
  generationBadge,
  relativeTime,
  versionBadges,
} from "./labels";
import { errorNotice } from "./notices";
import {
  FIXTURE_NOW,
  FIXTURE_V0,
  FIXTURE_V1,
  projectFixture,
  projectListFixture,
} from "./testing/fixtures";
import {
  changeGate,
  honestStates,
  listState,
  selectedVersionId,
  threadEntries,
  versionAllowance,
} from "./workbench-model";

describe("state labels", () => {
  it("say '7 of 9, 2 open' as it is, and never round open checks away", () => {
    expect(checksLabel({ passed: 7, failed: 2, warned: 0, skipped: 1 })).toMatchObject({
      text: "7 of 9, 2 open",
      open: 2,
      tone: "warning",
    });
    expect(checksLabel({ passed: 9, failed: 0, warned: 0, skipped: 0 })?.text).toBe(
      "9 of 9 passed",
    );
    expect(checksLabel(null)).toBeNull();
  });

  it("take every honest badge from STUDIO_COPY", () => {
    expect(generationBadge("fallback", "scaffold").label).toBe(STUDIO_COPY.scaffold.badge);
    expect(generationBadge("fallback", "checked").label).toBe(STUDIO_COPY.fallback.badge);
    expect(generationBadge("mixed", "checked").label).toBe(STUDIO_COPY.mixed.badge);
    const badges = versionBadges({
      mode: "mixed",
      status: "partial",
      blocks: { total: 3, model: 1, default: 2, user: 0, sample: 1 },
    }).map((badge) => badge.label);
    expect(badges).toEqual([
      STUDIO_COPY.mixed.badge,
      STUDIO_COPY.partial.badge,
      STUDIO_COPY.sample.badge,
    ]);
    expect(fillSummary({ total: 3, model: 1, default: 2, user: 0, sample: 0 })).toBe(
      "3 blocks: 1 by a model, 2 by code",
    );
  });

  it("count down to expiry and say when a project has expired", () => {
    const now = FIXTURE_NOW;
    expect(expiryLabel(new Date(now + 6.5 * 86_400_000).toISOString(), now)?.text).toBe(
      "Deleted in 6 days",
    );
    expect(expiryLabel(new Date(now + 5 * 3_600_000).toISOString(), now)).toMatchObject({
      text: "Deleted in 5 hours",
      urgent: true,
    });
    expect(expiryLabel(new Date(now - 1000).toISOString(), now)?.expired).toBe(true);
    expect(expiryLabel(null, now)).toBeNull();
    expect(relativeTime(new Date(now - 3 * 60_000).toISOString(), now)).toBe("3 minutes ago");
    expect(relativeTime(new Date(now - 10_000).toISOString(), now)).toBe("just now");
    expect(formatBytes(2048)).toBe("2.0 KB");
  });
});

describe("workbench model", () => {
  it("shows the versions left from versionLimit and offers Branch at the cap", () => {
    const { view } = projectFixture({ stage: "built", versionLimit: 2 });
    expect(versionAllowance(view)).toEqual({ used: 2, limit: 2, left: 0, atCap: true });
    expect(changeGate(view, FIXTURE_NOW)).toMatchObject({
      allowed: false,
      block: "version_cap",
      reason: STUDIO_COPY.versionLimit,
    });
    expect(versionAllowance(projectFixture({ versionLimit: 20 }).view).left).toBe(18);
  });

  it("disables changes with a reason while a run is active or after expiry", () => {
    expect(changeGate(projectFixture({ activeRun: true }).view, FIXTURE_NOW).block).toBe(
      "run_active",
    );
    expect(changeGate(projectFixture({ expired: true }).view, FIXTURE_NOW).block).toBe("expired");
    expect(changeGate(projectFixture().view, FIXTURE_NOW).allowed).toBe(true);
  });

  it("builds the thread in version order with badges, checks and run links", () => {
    const { view } = projectFixture({ stage: "built" });
    const entries = threadEntries(view);
    expect(entries.map((entry) => entry.version.number)).toEqual([0, 1]);
    expect(entries[0]?.badges[0]?.label).toBe(STUDIO_COPY.scaffold.badge);
    expect(entries[1]?.isHead).toBe(true);
    expect(entries[1]?.parentNumber).toBe(0);
    expect(entries[1]?.checks?.open).toBe(2);
    expect(entries[1]?.runHref).toMatch(/^\/runs\/[0-9a-f-]{36}$/);
    expect(selectedVersionId(view, FIXTURE_V0)).toBe(FIXTURE_V0);
    expect(selectedVersionId(view, "not-a-version")).toBe(FIXTURE_V1);
  });

  it("lists the designed honest states for the selected version", () => {
    const { view, versions } = projectFixture({ stage: "built", storageFull: true });
    const keys = honestStates(view, versions.get(FIXTURE_V1) ?? null, FIXTURE_NOW).map(
      (s) => s.key,
    );
    expect(keys).toEqual(["storage_full", "mixed", "partial", "sample", "out_of_scope"]);
    const scaffold = honestStates(view, versions.get(FIXTURE_V0) ?? null, FIXTURE_NOW);
    expect(scaffold.find((state) => state.key === "scaffold")?.body).toBe(
      STUDIO_COPY.scaffold.body,
    );
  });

  it("knows when the project list is empty, at its limit, or storage is full", () => {
    const { view } = projectFixture();
    expect(listState(projectListFixture([])).create.kind).toBe("empty");
    expect(listState(projectListFixture([view.project])).create.kind).toBe("ready");
    expect(
      listState(projectListFixture([view.project], { projects: { used: 3, limit: 3 } })).create,
    ).toEqual({ kind: "at_limit", used: 3, limit: 3 });
    expect(listState(projectListFixture([], { storageFull: true })).create.kind).toBe(
      "storage_full",
    );
  });
});

describe("checks tab model", () => {
  it("puts open results first and browser results under their own heading", () => {
    const { versions } = projectFixture({ stage: "built" });
    const view = checksView(versions.get(FIXTURE_V1)?.report ?? null);
    expect(view?.staticResults[0]?.status).toBe("fail");
    expect(view?.browserResults.map((result) => result.id)).toEqual(["browser.console-errors"]);
    expect(view?.browser.badge).toBe(STUDIO_COPY.browserChecks.badge);
    const contrast = view?.staticResults.find((result) => result.id === "a11y.contrast");
    expect(contrast === undefined ? null : resultTarget(contrast)).toEqual({
      pageId: "home",
      blockId: "hero",
    });
    expect(contrast === undefined ? null : measuredText(contrast)).toBe("3.9");
    expect(checksView(null)).toBeNull();
  });
});

describe("CSV preview in the browser", () => {
  it("types columns and keeps formulas as text", () => {
    const result = previewCsv(
      "monthly_sales.csv",
      'month,revenue,paid,closed\n2026-01-01,"1,200",yes,=SUM(A1:A9)\n2026-02-01,950,no,"x"\n',
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.preview.upload.name).toBe("monthly sales");
    expect(result.preview.rows).toBe(2);
    expect(result.preview.columns.map((column) => column.type)).toEqual([
      "date",
      "number",
      "boolean",
      "text",
    ]);
    expect(result.preview.sample[0]?.[3]).toBe("=SUM(A1:A9)");
  });

  it("refuses files the server would refuse, with the reason", () => {
    expect(previewCsv("a.csv", "")).toMatchObject({ ok: false, problem: "empty" });
    expect(previewCsv("a.csv", "a,b\n1\n")).toMatchObject({ ok: false, problem: "ragged_rows" });
    expect(previewCsv("a.csv", 'a\n"open\n')).toMatchObject({
      ok: false,
      problem: "unbalanced_quotes",
    });
    expect(previewCsv("a.csv", ",b\n1,2\n")).toMatchObject({ ok: false, problem: "no_header" });
    expect(previewCsv("a.csv", `a\n${"x".repeat(401)}\n`).ok).toBe(false);
    const wide = Array.from({ length: 25 }, (_, i) => `c${String(i)}`).join(",");
    expect(previewCsv("a.csv", `${wide}\n`)).toMatchObject({ problem: "too_many_columns" });
    const tall = `n\n${"1\n".repeat(2001)}`;
    expect(previewCsv("a.csv", tall)).toMatchObject({ problem: "too_many_rows" });
    expect(previewCsv("a.csv", "a\n".repeat(140_000))).toMatchObject({ problem: "too_large" });
    expect(CSV_PROBLEM_MESSAGES.too_large).toContain("256 KB");
  });

  it("splits quoted cells, escaped quotes and CRLF line ends", () => {
    expect(splitCsv('a,"b, c","say ""hi"""\r\n1,2,3')).toEqual([
      ["a", "b, c", 'say "hi"'],
      ["1", "2", "3"],
    ]);
    expect(datasetName(".csv")).toBe("Data");
  });
});

describe("error notices", () => {
  const error = (code: string, message = "Server said no") => ({
    status: 400,
    code: code as never,
    message,
    issues: [],
    retryAfterSeconds: 30,
  });

  it("use the honest copy for quotas, storage, the version cap and unchanged saves", () => {
    expect(errorNotice(error("storage_full"), "create").body).toBe(STUDIO_COPY.storageFull);
    expect(errorNotice(error("rate_limited"), "create").body).toBe(STUDIO_COPY.buildQuota);
    expect(errorNotice(error("rate_limited"), "change")).toMatchObject({
      body: STUDIO_COPY.changeQuota,
      retryAfterSeconds: 30,
    });
    expect(errorNotice(error("limit_reached"), "change").body).toBe(STUDIO_COPY.versionLimit);
    expect(errorNotice(error("unchanged"), "change").body).toBe(STUDIO_COPY.unchanged);
    expect(errorNotice(error("invalid_request", "Row 3 has 5 cells."), "dataset").body).toBe(
      `Row 3 has 5 cells. ${STUDIO_COPY.datasetRules}`,
    );
    expect(errorNotice(error("network"), "project").retryable).toBe(true);
  });
});
