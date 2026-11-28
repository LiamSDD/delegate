import {
  PUBLIC_SCAN_BLOCKING,
  PUBLIC_SCAN_RULES,
  PUBLIC_SCAN_VERDICTS,
  STUDIO_PUBLIC_PLAYBOOK_KEY,
  type PublicLinkStatus,
  type PublicScanResult,
  type PublicScanRule,
  type PublicScanVerdict,
} from "@delegate/studio";

import { LessonSchema, type Lesson, type LoggedEvent } from "./lessons";

export const STUDIO_PUBLIC_LESSONS_KEY = STUDIO_PUBLIC_PLAYBOOK_KEY;

function plural(count: number, noun: string): string {
  return `${String(count)} ${noun}${count === 1 ? "" : "s"}`;
}

function zeroed<K extends string>(keys: readonly K[]): Record<K, number> {
  return Object.fromEntries(keys.map((key) => [key, 0])) as Record<K, number>;
}

export function studioPublicLessons(events: readonly LoggedEvent[]): Lesson[] {
  const lessons: Lesson[] = [];
  const scans = events.filter(
    (event): event is Extract<LoggedEvent, { type: "studio.public.scanned" }> =>
      event.type === "studio.public.scanned",
  );
  const last = scans.at(-1);
  if (last !== undefined) {
    const counts = zeroed(PUBLIC_SCAN_RULES);
    for (const finding of last.payload.findings) counts[finding.rule] += 1;
    for (const rule of PUBLIC_SCAN_RULES) {
      if (counts[rule] === 0) continue;
      lessons.push(
        LessonSchema.parse({
          key: `critic:public_scan_${rule.replace(/-/g, "_")}`,
          kind: "critic",
          polarity: "avoid",
          text: `The public safety scan found ${plural(counts[rule], "finding")} of ${rule} (${PUBLIC_SCAN_BLOCKING[rule] === "block" ? "blocks publishing" : "keeps the page private"}).`,
          stepId: "scan",
        }),
      );
    }
    if (last.payload.findings.length === 0)
      lessons.push(
        LessonSchema.parse({
          key: "critic:public_scan_clean",
          kind: "critic",
          polarity: "keep",
          text: "The public safety scan found nothing on this kit page.",
          stepId: "scan",
        }),
      );
  }
  const resolved = events.find((event) => event.type === "approval.resolved");
  if (resolved?.type === "approval.resolved")
    lessons.push(
      LessonSchema.parse({
        key: `approval:public_${resolved.payload.resolution}`,
        kind: "approval",
        polarity: resolved.payload.resolution === "approved" ? "keep" : "avoid",
        text:
          resolved.payload.resolution === "approved"
            ? "The author approved the exact bytes for a public link."
            : "The public link was not approved, so nothing was published.",
        stepId: "approve",
      }),
    );
  return lessons;
}

export interface PublicLinkOutcome {
  status: PublicLinkStatus;
  reports: number;
}

export interface StudioPublicScanStats {
  key: typeof STUDIO_PUBLIC_PLAYBOOK_KEY;
  scans: number;
  verdicts: Record<PublicScanVerdict, number>;
  rules: Record<PublicScanRule, number>;
  pagesPerRule: Record<PublicScanRule, number>;
  links: number;
  reportedLinks: number;
  suspendedLinks: number;
  reportsPerLink: { none: number; one: number; two: number; threeOrMore: number };
}

export function studioPublicScanStats(
  scans: readonly Pick<PublicScanResult, "verdict" | "findings">[],
  links: readonly PublicLinkOutcome[],
): StudioPublicScanStats {
  const verdicts = zeroed(PUBLIC_SCAN_VERDICTS);
  const rules = zeroed(PUBLIC_SCAN_RULES);
  const pagesPerRule = zeroed(PUBLIC_SCAN_RULES);
  for (const scan of scans) {
    verdicts[scan.verdict] += 1;
    const seen = new Set<PublicScanRule>();
    for (const finding of scan.findings) {
      rules[finding.rule] += 1;
      seen.add(finding.rule);
    }
    for (const rule of seen) pagesPerRule[rule] += 1;
  }
  const reportsPerLink = { none: 0, one: 0, two: 0, threeOrMore: 0 };
  for (const link of links) {
    if (link.reports <= 0) reportsPerLink.none += 1;
    else if (link.reports === 1) reportsPerLink.one += 1;
    else if (link.reports === 2) reportsPerLink.two += 1;
    else reportsPerLink.threeOrMore += 1;
  }
  return {
    key: STUDIO_PUBLIC_PLAYBOOK_KEY,
    scans: scans.length,
    verdicts,
    rules,
    pagesPerRule,
    links: links.length,
    reportedLinks: links.filter((link) => link.reports > 0).length,
    suspendedLinks: links.filter((link) => link.status === "suspended").length,
    reportsPerLink,
  };
}
