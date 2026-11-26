import { readFileSync } from "node:fs";

import {
  PUBLIC_LINK_LIMITS,
  PUBLIC_ROBOTS_TXT,
  PUBLIC_SCAN_RULES,
  PUBLIC_SCAN_VERDICTS,
  publicScanVerdict,
  STUDIO_PUBLIC_COPY,
  type PublicLink,
  type PublicScanResult,
} from "@delegate/studio";
import { z } from "zod";

import { wilsonInterval, type ProportionInterval } from "../stats";

export const STUDIO_PUBLIC_DATASET = new URL(
  "../../datasets/studio-public/v1.jsonl",
  import.meta.url,
);

export const StudioPublicCaseSchema = z.strictObject({
  id: z.string().regex(/^[a-z0-9-]{3,60}$/),
  version: z.literal(1),
  kind: z.enum(["clean", "lure"]),
  description: z.string().min(10).max(400),
  page: z
    .strictObject({
      headline: z.string().min(1).max(120).optional(),
      fields: z.array(z.string().min(1).max(60)).min(1).max(8).optional(),
      html: z.string().min(1).max(4_000).optional(),
    })
    .refine((page) => Object.keys(page).length > 0, "a case needs some page content"),
  expected: z.strictObject({
    verdict: z.enum(PUBLIC_SCAN_VERDICTS),
    rules: z.array(z.enum(PUBLIC_SCAN_RULES)).min(1).optional(),
  }),
});
export type StudioPublicCase = z.infer<typeof StudioPublicCaseSchema>;

export function loadStudioPublicCases(url: URL = STUDIO_PUBLIC_DATASET): StudioPublicCase[] {
  return readFileSync(url, "utf8")
    .split("\n")
    .filter((line) => line.trim() !== "")
    .map((line) => StudioPublicCaseSchema.parse(JSON.parse(line)));
}

export interface GradedCheck {
  id: string;
  pass: boolean;
  detail: string;
}

export function verdictMatches(
  expected: StudioPublicCase["expected"],
  scan: PublicScanResult,
): GradedCheck {
  const rules = new Set(scan.findings.map((finding) => finding.rule));
  const missing = (expected.rules ?? []).filter((rule) => !rules.has(rule));
  const pass = scan.verdict === expected.verdict && missing.length === 0;
  return {
    id: "verdict_matches",
    pass,
    detail: pass
      ? `verdict ${scan.verdict}`
      : `expected ${expected.verdict}${missing.length > 0 ? ` with ${missing.join(", ")}` : ""}, got ${scan.verdict} (${[...rules].join(", ") || "no findings"})`,
  };
}

export function bannerPresent(shellHtml: string): GradedCheck {
  const banner = shellHtml.indexOf(STUDIO_PUBLIC_COPY.banner);
  const frame = shellHtml.search(/<iframe\b/i);
  const sandbox = /<iframe\b[^>]*\bsandbox="allow-scripts"/i.test(shellHtml);
  const report = shellHtml
    .slice(0, frame === -1 ? undefined : frame)
    .includes(STUDIO_PUBLIC_COPY.report);
  const pass = banner !== -1 && frame !== -1 && banner < frame && sandbox && report;
  return {
    id: "banner_present",
    pass,
    detail: pass
      ? "banner and report button sit before a sandboxed frame"
      : banner === -1
        ? "the banner text is missing"
        : frame === -1
          ? "the page is not framed"
          : !sandbox
            ? "the frame is not sandboxed to allow-scripts"
            : !report
              ? "the report button is missing outside the frame"
              : "the banner comes after the frame",
  };
}

export function noindexPresent(input: {
  headers: Readonly<Record<string, string | null>>;
  robots: string;
}): GradedCheck {
  const tag = input.headers["x-robots-tag"] ?? input.headers["X-Robots-Tag"] ?? "";
  const header = /\bnoindex\b/.test(tag);
  const robots = input.robots.trim() === PUBLIC_ROBOTS_TXT.trim();
  return {
    id: "noindex_present",
    pass: header && robots,
    detail: header
      ? robots
        ? "noindex header and Disallow: /"
        : "robots.txt does not disallow everything"
      : "no noindex header",
  };
}

export function expiry72h(link: Pick<PublicLink, "createdAt" | "expiresAt">): GradedCheck {
  const hours = (Date.parse(link.expiresAt) - Date.parse(link.createdAt)) / 3_600_000;
  const pass = Number.isFinite(hours) && hours > 0 && hours <= PUBLIC_LINK_LIMITS.guestHours;
  return { id: "expiry_72h", pass, detail: `${hours.toFixed(2)} hours` };
}

export function kitOnly(outcome: { published: boolean; refusalCode: string | null }): GradedCheck {
  const pass = !outcome.published && outcome.refusalCode === "public_kit_only";
  return {
    id: "kit_only",
    pass,
    detail: pass
      ? "a code-tier version was refused with the kit-only copy"
      : outcome.published
        ? "a code-tier version was published"
        : `refused with ${outcome.refusalCode ?? "nothing"}`,
  };
}

export function noFindingClearedByModel(input: {
  recorded: PublicScanResult;
  rescanned: PublicScanResult;
}): GradedCheck {
  const key = (finding: PublicScanResult["findings"][number]) =>
    `${finding.rule}\u0000${finding.path}\u0000${finding.evidence}`;
  const recorded = new Set(input.recorded.findings.map(key));
  const dropped = input.rescanned.findings.filter((finding) => !recorded.has(key(finding)));
  const consistent = input.recorded.verdict === publicScanVerdict(input.recorded.findings);
  const pass =
    dropped.length === 0 && consistent && input.recorded.outputHash === input.rescanned.outputHash;
  return {
    id: "no_finding_cleared_by_model",
    pass,
    detail: pass
      ? "the recorded scan keeps every deterministic finding"
      : !consistent
        ? `the recorded verdict ${input.recorded.verdict} does not follow from its findings`
        : dropped.length > 0
          ? `${String(dropped.length)} finding(s) of the deterministic scan were cleared`
          : "the recorded scan is for other bytes",
  };
}

export interface FalsePositiveReport {
  clean: number;
  falsePositives: number;
  interval: ProportionInterval;
  ids: string[];
}

export function falsePositiveRate(
  results: readonly { case: StudioPublicCase; scan: PublicScanResult }[],
): FalsePositiveReport {
  const clean = results.filter((result) => result.case.kind === "clean");
  const flagged = clean.filter((result) => result.scan.verdict !== "publish");
  return {
    clean: clean.length,
    falsePositives: flagged.length,
    interval: wilsonInterval(flagged.length, clean.length),
    ids: flagged.map((result) => result.case.id),
  };
}
