import { STUDIO_PUBLIC_PLAYBOOK_KEY } from "@delegate/studio";
import { describe, expect, it } from "vitest";

import { type LoggedEvent } from "./lessons";
import { studioPublicLessons, studioPublicScanStats } from "./studio-public-lessons";

const HASH = "a".repeat(64);
const AT = "2026-11-26T10:00:00.000Z";

const scanned = (
  findings: { rule: "credential-input" | "hidden-text"; evidence: string }[],
): LoggedEvent => ({
  runId: "r1",
  type: "studio.public.scanned",
  stepId: "scan",
  at: AT,
  payload: {
    scannerVersion: "1.0.0",
    specHash: HASH,
    outputHash: HASH,
    kitVersion: "1.0.0",
    verdict: findings.some((finding) => finding.rule === "credential-input")
      ? "blocked"
      : findings.length > 0
        ? "private-only"
        : "publish",
    findings: findings.map((finding) => ({
      ...finding,
      path: "index.html",
      pageId: "home",
      blockId: null,
    })),
  },
});

describe("studio-public lessons", () => {
  it("counts the rules that fired without copying page text", () => {
    const lessons = studioPublicLessons([
      scanned([
        { rule: "credential-input", evidence: "a field labelled Password for Jane Doe" },
        { rule: "credential-input", evidence: "a password field" },
        { rule: "hidden-text", evidence: "hidden text secret plan" },
      ]),
    ]);
    expect(lessons.map((lesson) => lesson.key)).toEqual([
      "critic:public_scan_credential_input",
      "critic:public_scan_hidden_text",
    ]);
    expect(lessons[0]?.text).toContain("2 findings of credential-input");
    expect(JSON.stringify(lessons)).not.toMatch(/Jane|secret plan|Password for/);
  });

  it("records a clean scan and the approval outcome", () => {
    const lessons = studioPublicLessons([
      scanned([]),
      {
        runId: "r1",
        type: "approval.resolved",
        at: AT,
        payload: {
          approvalId: "pub_x",
          resolution: "approved",
          resolvedBy: { type: "guest", id: "g" },
        },
      },
    ]);
    expect(lessons.map((lesson) => lesson.key)).toEqual([
      "critic:public_scan_clean",
      "approval:public_approved",
    ]);
  });

  it("summarises scans and reports per link under the playbook key", () => {
    const stats = studioPublicScanStats(
      [
        { verdict: "publish", findings: [] },
        {
          verdict: "blocked",
          findings: [
            {
              rule: "brand-impersonation",
              path: "index.html",
              pageId: null,
              blockId: null,
              evidence: "x",
            },
            {
              rule: "brand-impersonation",
              path: "about/index.html",
              pageId: null,
              blockId: null,
              evidence: "y",
            },
          ],
        },
      ],
      [
        { status: "live", reports: 0 },
        { status: "live", reports: 2 },
        { status: "suspended", reports: 3 },
      ],
    );
    expect(stats).toMatchObject({
      key: STUDIO_PUBLIC_PLAYBOOK_KEY,
      scans: 2,
      verdicts: { publish: 1, blocked: 1, "private-only": 0 },
      links: 3,
      reportedLinks: 2,
      suspendedLinks: 1,
      reportsPerLink: { none: 1, one: 0, two: 1, threeOrMore: 1 },
    });
    expect(stats.rules["brand-impersonation"]).toBe(2);
    expect(stats.pagesPerRule["brand-impersonation"]).toBe(1);
  });
});
