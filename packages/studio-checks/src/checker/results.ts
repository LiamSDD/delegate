import { type CheckId, type CheckResult, type CheckTier } from "@delegate/studio";

export const MAX_RESULTS_PER_CHECK = 12;

const SLUG = /^[a-z][a-z0-9-]{0,31}$/;

export interface Finding {
  status: "fail" | "warn";
  evidence: string;
  title?: string;
  measured?: number | string;
  pageId?: string | undefined;
  blockId?: string | undefined;
  slot?: string | undefined;
  fixable?: boolean;
}

export interface Outcome {
  status: CheckResult["status"];
  evidence: string;
  title?: string;
  measured?: number | string;
}

export function clip(text: string, max: number): string {
  const flat = text.replace(/\s+/g, " ").trim();
  if (flat.length <= max) return flat;
  return `${flat.slice(0, max - 1).trimEnd()}…`;
}

export function quote(text: string, max = 60): string {
  return `"${clip(text, max)}"`;
}

export function makeResult(
  id: CheckId,
  title: string,
  outcome: Outcome & Omit<Finding, "status" | "evidence" | "title" | "measured">,
  tier: CheckTier = "static",
): CheckResult {
  const result: CheckResult = {
    id,
    tier,
    status: outcome.status,
    title: clip(outcome.title ?? title, 80) || id,
    evidence: clip(outcome.evidence, 400),
    fixable:
      outcome.status === "fail" || outcome.status === "warn" ? (outcome.fixable ?? false) : false,
  };
  if (outcome.measured !== undefined)
    result.measured =
      typeof outcome.measured === "number"
        ? Number.isFinite(outcome.measured)
          ? outcome.measured
          : 0
        : clip(outcome.measured, 80);
  if (outcome.pageId !== undefined && SLUG.test(outcome.pageId)) result.pageId = outcome.pageId;
  if (outcome.blockId !== undefined && SLUG.test(outcome.blockId)) result.blockId = outcome.blockId;
  if (outcome.slot !== undefined && outcome.slot !== "") result.slot = clip(outcome.slot, 40);
  return result;
}

export function emit(
  id: CheckId,
  title: string,
  findings: readonly Finding[],
  pass: Outcome,
): CheckResult[] {
  if (findings.length === 0) return [makeResult(id, title, pass)];
  const ordered = [...findings].sort((a, b) =>
    a.status === b.status ? 0 : a.status === "fail" ? -1 : 1,
  );
  const shown = ordered.slice(0, MAX_RESULTS_PER_CHECK - 1);
  const rest = ordered.slice(MAX_RESULTS_PER_CHECK - 1);
  const results = shown.map((finding) => makeResult(id, title, finding));
  if (rest.length === 1 && rest[0] !== undefined) results.push(makeResult(id, title, rest[0]));
  else if (rest.length > 1) {
    const failing = rest.some((finding) => finding.status === "fail");
    const first = rest[0];
    results.push(
      makeResult(id, title, {
        status: failing ? "fail" : "warn",
        title: `${String(rest.length)} more like this`,
        evidence: `${String(rest.length)} more places have the same problem, for example: ${first?.evidence ?? ""}`,
        measured: rest.length,
        fixable: rest.every((finding) => finding.fixable === true),
      }),
    );
  }
  return results;
}

export function skipped(id: CheckId, title: string, evidence: string): CheckResult[] {
  return [makeResult(id, title, { status: "skipped", evidence })];
}

export function plural(count: number, one: string, many = `${one}s`): string {
  return `${String(count)} ${count === 1 ? one : many}`;
}
