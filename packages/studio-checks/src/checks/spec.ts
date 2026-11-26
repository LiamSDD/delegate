import {
  ProjectSpecSchema,
  STUDIO_LIMITS,
  validateSpec,
  type CheckResult,
  type SpecIssueCode,
} from "@delegate/studio";
import { specHash, outputHash, sha256Hex } from "@delegate/studio/node";

import { type CheckContext } from "../checker/context";
import { emit, plural, type Finding } from "../checker/results";

const SLOT_ISSUES: ReadonlySet<SpecIssueCode> = new Set([
  "missing_slot",
  "wrong_slot_type",
  "slot_too_long",
  "slot_out_of_range",
  "option_not_allowed",
  "list_size",
  "unknown_slot",
  "link_not_allowed",
]);

export function specValid(context: CheckContext): CheckResult[] {
  const title = "The project description is valid";
  const parsed = ProjectSpecSchema.safeParse(context.spec);
  const findings: Finding[] = [];
  if (!parsed.success)
    findings.push({
      status: "fail",
      evidence: `The project file does not have the expected shape: ${parsed.error.issues[0]?.message ?? "unknown problem"}`,
      fixable: false,
    });
  for (const issue of validateSpec(context.spec, context.catalogue)) {
    const location = { pageId: issue.pageId, blockId: issue.blockId };
    const refillable =
      SLOT_ISSUES.has(issue.code) &&
      issue.slot !== undefined &&
      context.refillable(location, issue.slot);
    findings.push({
      status: "fail",
      evidence: `${context.describe(location)}: ${issue.message}.`,
      measured: issue.code,
      ...location,
      slot: issue.slot,
      fixable: refillable,
    });
  }
  return emit("spec.valid", title, findings, {
    status: "pass",
    evidence: `${plural(context.spec.pages.length, "page")} and ${plural(context.blocks.length, "block")} match kit ${context.catalogue.kitVersion}; nothing is missing or out of range.`,
    measured: 0,
  });
}

export function compileDeterministic(context: CheckContext): CheckResult[] {
  const title = "The files are exactly what this version compiles to";
  const findings: Finding[] = [];
  const { manifest } = context;
  const recomputedSpec = specHash(context.spec);
  if (recomputedSpec !== manifest.specHash)
    findings.push({
      status: "fail",
      evidence: `The files were compiled from a different version of the project (spec ${manifest.specHash.slice(0, 12)}, this version is ${recomputedSpec.slice(0, 12)}).`,
    });
  const entries = new Map(manifest.files.map((entry) => [entry.path, entry]));
  const seen = new Set<string>();
  const hashed: { path: string; sha256: string }[] = [];
  for (const file of context.input.files) {
    if (seen.has(file.path)) {
      findings.push({ status: "fail", evidence: `${file.path} appears twice in the output.` });
      continue;
    }
    seen.add(file.path);
    const bytes =
      file.encoding === "utf8"
        ? new TextEncoder().encode(file.content)
        : Uint8Array.from(atob(file.content), (char) => char.charCodeAt(0));
    const sha = sha256Hex(bytes);
    hashed.push({ path: file.path, sha256: sha });
    const entry = entries.get(file.path);
    if (entry === undefined) {
      findings.push({
        status: "fail",
        evidence: `${file.path} is in the output but not in the compile manifest.`,
      });
      continue;
    }
    if (
      sha !== file.sha256 ||
      sha !== entry.sha256 ||
      bytes.byteLength !== entry.bytes ||
      file.bytes !== bytes.byteLength
    )
      findings.push({
        status: "fail",
        evidence: `${file.path} does not match its recorded fingerprint: its bytes were changed after the compile.`,
      });
  }
  for (const entry of manifest.files)
    if (!seen.has(entry.path))
      findings.push({
        status: "fail",
        evidence: `${entry.path} is in the compile manifest but missing from the output.`,
      });
  const recomputed = outputHash(hashed);
  if (recomputed !== manifest.outputHash)
    findings.push({
      status: "fail",
      evidence: `Recomputing the fingerprint of the served files gives ${recomputed.slice(0, 12)}, the manifest says ${manifest.outputHash.slice(0, 12)}.`,
      measured: recomputed.slice(0, 12),
    });
  return emit("compile.deterministic", title, findings, {
    status: "pass",
    evidence: `Recomputed from ${plural(context.served.length, "served file")}: output ${recomputed.slice(0, 12)} for spec ${recomputedSpec.slice(0, 12)}, the same as the compile recorded.`,
    measured: recomputed.slice(0, 12),
  });
}

function kilobytes(bytes: number): string {
  return bytes >= 1_048_576
    ? `${(bytes / 1_048_576).toFixed(2)} MB`
    : `${String(Math.ceil(bytes / 1024))} KB`;
}

export function compileSize(context: CheckContext): CheckResult[] {
  const title = "The site fits its size budget";
  const total = context.served.reduce((sum, file) => sum + file.bytes, 0);
  const all = context.input.files.reduce((sum, file) => sum + file.bytes, 0);
  const findings: Finding[] = [];
  if (all > STUDIO_LIMITS.outputBytes)
    findings.push({
      status: "fail",
      evidence: `The output is ${kilobytes(all)}; the budget is ${kilobytes(STUDIO_LIMITS.outputBytes)}. Fewer or shorter blocks would fit.`,
      measured: all,
    });
  else if (total > STUDIO_LIMITS.outputBytes * 0.9)
    findings.push({
      status: "warn",
      evidence: `The served pages are ${kilobytes(total)}, over 90% of the ${kilobytes(STUDIO_LIMITS.outputBytes)} budget.`,
      measured: total,
    });
  if (context.input.files.length > STUDIO_LIMITS.outputFiles)
    findings.push({
      status: "fail",
      evidence: `The output has ${String(context.input.files.length)} files; at most ${String(STUDIO_LIMITS.outputFiles)} are allowed.`,
      measured: context.input.files.length,
    });
  if (context.manifest.totalBytes !== all)
    findings.push({
      status: "fail",
      evidence: `The manifest records ${kilobytes(context.manifest.totalBytes)} but the files add up to ${kilobytes(all)}.`,
      measured: all,
    });
  for (const page of context.pages)
    if (page.doc.source.length > 512 * 1024)
      findings.push({
        status: "warn",
        evidence: `${page.urlPath ?? page.file} alone is ${kilobytes(page.doc.source.length)}, slow on a phone connection.`,
        ...(page.pageId === null ? {} : { pageId: page.pageId }),
        measured: page.doc.source.length,
      });
  return emit("compile.size", title, findings, {
    status: "pass",
    evidence: `${kilobytes(total)} served across ${plural(context.served.length, "file")}, within the ${kilobytes(STUDIO_LIMITS.outputBytes)} budget.`,
    measured: total,
  });
}
