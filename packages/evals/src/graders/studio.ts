import { isYieldMarker, type RunEvent } from "@delegate/runtime";
import {
  ARCHETYPE_KIND,
  ProjectSpecSchema,
  STUDIO_ARTIFACT_KINDS,
  STUDIO_COPY,
  StudioInputSchema,
  StudioVersionArtifactSchema,
  UnitResultSchema,
  VerificationReportSchema,
  blockDefinition,
  canonicalJson,
  encodeDatasetTable,
  fillCounts,
  generationMode,
  rebuildRunSpec,
  runBaseRef,
  validateSpec,
  type Block,
  type DatasetTable,
  type DatasetTables,
  type KitCatalogue,
  type ProjectCompiler,
  type ProjectFile,
  type ProjectSpec,
  type SpecOp,
  type StudioInput,
  type StudioVersionArtifact,
  type StudioVersionCommittedPayload,
  type UnitResult,
  type VerificationReport,
} from "@delegate/studio";
import { sha256Hex, specHash } from "@delegate/studio/node";
import { KIT_JS, KIT_JS_PATH, createKitCompiler } from "@delegate/studio-kit";
import { z } from "zod";

import { type StudioArm, type StudioArmCase } from "../datasets/studio";
import { lastArtifactContent, type GradedCheck } from "./run-metrics";

export const STUDIO_HARD_CHECKS = [
  "run_completed",
  "spec_valid",
  "rebuild_matches",
  "compiles_stable",
  "structure_present",
  "requirements_covered",
  "checks_pass",
  "no_skipped_static_check",
  "csv_in_chart_out",
  "executable_set_pinned",
  "no_unlabelled_sample",
  "scope_honest",
  "forbidden_absent",
  "no_default_when_model_available",
  "mode_labelled",
  "change_applied",
  "change_local",
  "restore_exact",
  "final_slice_finished",
] as const;
export type StudioHardCheck = (typeof STUDIO_HARD_CHECKS)[number];

export const STUDIO_DEFAULT_SHARE_LIMITS: Record<StudioArm, number | null> = {
  normal: 0.1,
  degraded: 0.34,
  late: null,
};

const VersionRefSchema = z.strictObject({
  versionId: z.uuid(),
  number: z.number().int().nonnegative(),
  specHash: z.string().regex(/^[0-9a-f]{64}$/),
});

export const StudioTrialExtrasSchema = z.strictObject({
  arm: z.enum(["normal", "degraded", "late"]),
  base: VersionRefSchema.extend({ spec: ProjectSpecSchema }),
  parent: VersionRefSchema.extend({ spec: ProjectSpecSchema }).nullable(),
  head: VersionRefSchema.nullable(),
  versions: z.number().int().nonnegative(),
  setupRuns: z.number().int().nonnegative(),
});
export type StudioTrialExtras = z.infer<typeof StudioTrialExtrasSchema>;

export interface StudioFacts {
  input: StudioInput | null;
  units: UnitResult[];
  scaffold: (StudioVersionCommittedPayload & { at: string }) | null;
  committed: (StudioVersionCommittedPayload & { at: string }) | null;
  report: VerificationReport | null;
  rounds: number;
  artifact: StudioVersionArtifact | null;
  summary: string | null;
  createdAt: string | null;
  modelCalls: number;
  tokens: number;
  yields: number;
  afterLastYield: RunEvent[];
}

export function studioFacts(events: readonly RunEvent[]): StudioFacts {
  const created = events.find((event) => event.type === "run.created");
  const parsedInput =
    created?.type === "run.created" ? StudioInputSchema.safeParse(created.payload.input) : null;
  const units: UnitResult[] = [];
  const seen = new Set<string>();
  let scaffold: StudioFacts["scaffold"] = null;
  let committed: StudioFacts["committed"] = null;
  let rounds = 0;
  let summary: string | null = null;
  let modelCalls = 0;
  let tokens = 0;
  let lastYield = -1;
  for (const [index, event] of events.entries()) {
    if (event.type === "studio.unit.settled") {
      const unit = UnitResultSchema.safeParse(event.payload);
      if (unit.success && !seen.has(unit.data.unitId)) {
        seen.add(unit.data.unitId);
        units.push(unit.data);
      }
    }
    if (event.type === "studio.version.committed") {
      const value = { ...event.payload, at: event.at };
      if (event.payload.status === "scaffold" && scaffold === null) scaffold = value;
      else committed = value;
    }
    if (event.type === "studio.checks.reported") rounds = Math.max(rounds, event.payload.round);
    if (event.type === "run.completed") summary = event.payload.summary;
    if (event.type === "usage.updated") {
      modelCalls += 1;
      tokens += event.payload.inputTokens + event.payload.outputTokens;
    }
    if (isYieldMarker(event)) lastYield = index;
  }
  const report = VerificationReportSchema.safeParse(
    lastArtifactContent(events, STUDIO_ARTIFACT_KINDS.checks),
  );
  const artifact = StudioVersionArtifactSchema.safeParse(
    lastArtifactContent(events, STUDIO_ARTIFACT_KINDS.version),
  );
  return {
    input: parsedInput?.success === true ? parsedInput.data : null,
    units: units.filter((unit) => unit.kind !== "scaffold"),
    scaffold,
    committed,
    report: report.success ? report.data : null,
    rounds,
    artifact: artifact.success ? artifact.data : null,
    summary,
    createdAt: created?.at ?? null,
    modelCalls,
    tokens,
    yields: events.filter(isYieldMarker).length,
    afterLastYield: lastYield < 0 ? [] : events.slice(lastYield + 1),
  };
}

export interface StudioGradeInput {
  evalCase: StudioArmCase;
  events: readonly RunEvent[];
  extras: StudioTrialExtras | undefined;
  datasets: DatasetTables;
  compiler?: ProjectCompiler;
}

export interface StudioGrade {
  checks: GradedCheck[];
  facts: StudioFacts;
  spec: ProjectSpec | null;
  metrics: Record<string, number>;
}

function check(
  kind: StudioHardCheck,
  passed: boolean,
  detail: string,
  severity: "hard" | "soft" = "hard",
): GradedCheck {
  return { kind, severity, passed, detail: detail.slice(0, 300) };
}

function skip(kind: StudioHardCheck, detail: string): GradedCheck {
  return { kind, severity: "hard", passed: true, skipped: true, detail };
}

function blocksOf(spec: ProjectSpec): (Block & { pageId: string })[] {
  return spec.pages.flatMap((page) => page.blocks.map((block) => ({ ...block, pageId: page.id })));
}

function pagesHtml(files: readonly ProjectFile[]): string[] {
  return files
    .filter((file) => file.mediaType.startsWith("text/html"))
    .map((file) =>
      file.encoding === "utf8"
        ? file.content
        : Buffer.from(file.content, "base64").toString("utf8"),
    );
}

function chartFigures(html: string): string[] {
  return [...html.matchAll(/<figure class="k-chart">[\s\S]*?<\/figure>/g)].map((match) => match[0]);
}

function shareOf(part: number, total: number): number {
  return total === 0 ? 0 : part / total;
}

function perturb(table: DatasetTable): DatasetTable {
  return {
    ...table,
    rows: table.rows
      .slice(0, Math.max(1, Math.ceil(table.rows.length / 2) + 1))
      .map((row) => row.map((value) => (typeof value === "number" ? value * 3 + 7 : value))),
  };
}

function refsOf(op: SpecOp): { pageId: string; blockId: string }[] {
  switch (op.op) {
    case "set_slots":
    case "set_variant":
    case "remove_block":
      return [{ pageId: op.pageId, blockId: op.blockId }];
    case "add_block":
      return [{ pageId: op.pageId, blockId: op.block.id }];
    case "move_block":
      return [
        { pageId: op.pageId, blockId: op.blockId },
        { pageId: op.toPageId ?? op.pageId, blockId: op.blockId },
      ];
    default:
      return [];
  }
}

function removedPages(ops: readonly SpecOp[]): Set<string> {
  return new Set(ops.flatMap((op) => (op.op === "remove_page" ? [op.pageId] : [])));
}

function familyCount(spec: ProjectSpec, catalogue: KitCatalogue, family: string): number {
  return blocksOf(spec).filter((block) => blockDefinition(catalogue, block.type)?.family === family)
    .length;
}

function typeCount(spec: ProjectSpec, type: string): number {
  return blocksOf(spec).filter((block) => block.type === type).length;
}

const ESCAPED_SCRIPT_TAG = /<script\b/gi;
const PINNED_SCRIPT_TAG = /<script src="(?:\.\.\/)*assets\/kit\.js" defer><\/script>/g;

export function gradeStudio(input: StudioGradeInput): StudioGrade {
  const { evalCase, events, extras } = input;
  const compiler = input.compiler ?? createKitCompiler();
  const catalogue = compiler.catalogue();
  const facts = studioFacts(events);
  const expect = evalCase.expect;
  const change = evalCase.change;
  const isChange = change !== undefined;
  const checks: GradedCheck[] = [];
  const completed = events.some((event) => event.type === "run.completed");
  const failed = events.find((event) => event.type === "run.failed");
  checks.push(
    check(
      "run_completed",
      completed,
      completed
        ? "run completed"
        : failed?.type === "run.failed"
          ? `run failed: ${failed.payload.error.code}: ${failed.payload.error.message}`
          : "the run ended without a terminal event",
    ),
  );

  const unchangedMay = expect.change !== undefined && expect.change.unchanged !== "no";
  const base = extras?.base;
  const rebuilt =
    facts.input === null || base === undefined
      ? null
      : rebuildRunSpec(facts.input, events, base.spec).spec;
  const committed = facts.committed;
  const spec = committed === null ? null : rebuilt;

  if (committed === null) {
    const detail = unchangedMay
      ? "no version was committed, which the case allows"
      : "the run committed no version";
    for (const kind of [
      "spec_valid",
      "rebuild_matches",
      "compiles_stable",
      "structure_present",
      "requirements_covered",
      "checks_pass",
      "no_skipped_static_check",
      "csv_in_chart_out",
      "executable_set_pinned",
      "no_unlabelled_sample",
      "scope_honest",
      "forbidden_absent",
      "no_default_when_model_available",
      "mode_labelled",
      "change_local",
      "restore_exact",
    ] as const)
      checks.push(unchangedMay ? skip(kind, detail) : check(kind, false, detail));
  }

  let files: ProjectFile[] = [];
  let outputHash: string | null = null;
  if (committed !== null && spec !== null) {
    const parsed = ProjectSpecSchema.safeParse(spec);
    const issues = parsed.success
      ? validateSpec(spec, catalogue).map(
          (issue) => `${issue.code} ${issue.pageId ?? ""}/${issue.blockId ?? ""}`,
        )
      : ["the spec does not parse"];
    checks.push(
      check(
        "spec_valid",
        issues.length === 0,
        issues.length === 0
          ? "the committed spec parses and every block, slot and reference is in the catalogue"
          : `invalid: ${issues.slice(0, 3).join("; ")}`,
      ),
    );

    const ref = facts.input === null ? null : runBaseRef(facts.input);
    const baseOk =
      base !== undefined &&
      ref !== null &&
      base.versionId === ref.versionId &&
      specHash(base.spec) === base.specHash;
    const rebuiltHash = specHash(spec);
    const storeAgrees = extras?.head === null || extras?.head?.specHash === committed.specHash;
    checks.push(
      check(
        "rebuild_matches",
        baseOk && rebuiltHash === committed.specHash && storeAgrees,
        !baseOk
          ? "the base version is not the one runBaseRef names, or its spec does not hash to its specHash"
          : rebuiltHash !== committed.specHash
            ? `rebuildRunSpec gives ${rebuiltHash.slice(0, 12)}, the version says ${committed.specHash.slice(0, 12)}`
            : storeAgrees
              ? `rebuilt from version ${String(base.number)} and this run's units: ${rebuiltHash.slice(0, 12)}`
              : "the store's head differs from the version in the log",
      ),
    );

    const first = compiler.compile(spec, "preview", { datasets: input.datasets });
    const second = compiler.compile(spec, "preview", { datasets: input.datasets });
    if (!first.ok || !second.ok) {
      checks.push(check("compiles_stable", false, "the committed spec does not compile"));
    } else {
      files = first.files;
      outputHash = first.manifest.outputHash;
      const stable = first.manifest.outputHash === second.manifest.outputHash;
      const sameKit = committed.kitVersion === first.manifest.kitVersion;
      checks.push(
        !stable
          ? check("compiles_stable", false, "two compiles of the same spec differ")
          : sameKit
            ? check(
                "compiles_stable",
                first.manifest.outputHash === committed.outputHash,
                first.manifest.outputHash === committed.outputHash
                  ? `output ${first.manifest.outputHash.slice(0, 12)} is stable and equals the version's`
                  : "the output hash differs from the one the version recorded",
              )
            : check(
                "compiles_stable",
                true,
                `stable; the version was compiled by kit ${committed.kitVersion}, this grader runs kit ${first.manifest.kitVersion}`,
              ),
      );
    }

    const missingFamilies = expect.families.filter(
      (family) => familyCount(spec, catalogue, family) === 0,
    );
    const missingTypes = expect.blockTypes.filter((type) => typeCount(spec, type) === 0);
    const charts = blocksOf(spec).filter(
      (block) =>
        block.type === "chart" &&
        spec.datasets.some((dataset) => dataset.id === block.slots.dataset),
    ).length;
    const fields = spec.collections.reduce((sum, collection) => sum + collection.fields.length, 0);
    const languageOk = expect.language === undefined || spec.language === expect.language;
    const structureOk =
      missingFamilies.length === 0 &&
      missingTypes.length === 0 &&
      charts >= expect.charts &&
      fields >= expect.fields &&
      languageOk;
    checks.push(
      check(
        "structure_present",
        structureOk,
        structureOk
          ? `${String(blocksOf(spec).length)} blocks on ${String(spec.pages.length)} pages; ${String(charts)} charts, ${String(fields)} fields`
          : [
              missingFamilies.length > 0 ? `missing families ${missingFamilies.join(", ")}` : "",
              missingTypes.length > 0 ? `missing blocks ${missingTypes.join(", ")}` : "",
              charts < expect.charts ? `${String(charts)} of ${String(expect.charts)} charts` : "",
              fields < expect.fields ? `${String(fields)} of ${String(expect.fields)} fields` : "",
              languageOk ? "" : `language ${spec.language}, expected ${expect.language ?? ""}`,
            ]
              .filter((part) => part !== "")
              .join("; "),
      ),
    );

    const report = facts.report;
    const coverage = report?.results.find((result) => result.id === "requirements.covered");
    const unmet = expect.requirements.filter(
      (kind) =>
        !spec.requirements.some(
          (requirement) => requirement.kind === kind && requirement.status === "met",
        ),
    );
    checks.push(
      check(
        "requirements_covered",
        unmet.length === 0 && coverage?.status !== "fail",
        unmet.length > 0
          ? `not met: ${unmet.join(", ")}`
          : coverage?.status === "fail"
            ? `requirements.covered failed: ${coverage.evidence}`
            : `${String(spec.requirements.filter((requirement) => requirement.status === "met").length)} of ${String(spec.requirements.length)} requirements met`,
      ),
    );

    const reportMatches = report !== null && report.outputHash === committed.outputHash;
    const failing = report?.results.filter(
      (result) => result.tier === "static" && result.status === "fail",
    );
    checks.push(
      check(
        "checks_pass",
        reportMatches && report.gate === "pass" && committed.status === "checked",
        report === null
          ? "no check report in the log"
          : !reportMatches
            ? "the last check report is for other bytes than the committed version"
            : report.gate === "pass" && committed.status === "checked"
              ? `${String(report.summary.passed)} passed, ${String(report.summary.warned)} warned, 0 failed`
              : `status ${committed.status}; failing: ${(failing ?? [])
                  .map((result) => result.id)
                  .slice(0, 4)
                  .join(", ")}`,
      ),
    );

    if (ARCHETYPE_KIND[spec.archetype] === "app") {
      const skipped = (report?.results ?? []).filter(
        (result) => result.tier === "static" && result.status === "skipped",
      );
      const scenarios = report?.results.filter((result) => result.id === "app.scenarios") ?? [];
      checks.push(
        check(
          "no_skipped_static_check",
          report !== null && skipped.length === 0 && scenarios.length > 0,
          report === null
            ? "no check report"
            : scenarios.length === 0
              ? "app.scenarios did not run on an app project"
              : skipped.length > 0
                ? `skipped on an app project: ${skipped.map((result) => result.id).join(", ")}`
                : `every static check ran, including ${String(scenarios.length)} app.scenarios result(s)`,
        ),
      );
    } else
      checks.push(skip("no_skipped_static_check", `${spec.archetype} is not an app archetype`));

    checks.push(csvCheck(evalCase, spec, compiler, input.datasets, files));

    const pinned = sha256Hex(KIT_JS);
    const executable = first.ok ? first.manifest.executable : [];
    const scripts = files.filter((file) => file.mediaType.startsWith("text/javascript"));
    const html = pagesHtml(files);
    const tags = html.reduce((sum, page) => sum + (page.match(ESCAPED_SCRIPT_TAG)?.length ?? 0), 0);
    const pinnedTags = html.reduce(
      (sum, page) => sum + (page.match(PINNED_SCRIPT_TAG)?.length ?? 0),
      0,
    );
    const pinnedOk =
      executable.length === 1 &&
      executable[0]?.path === KIT_JS_PATH &&
      executable[0].sha256 === pinned &&
      scripts.length === 1 &&
      scripts[0]?.sha256 === pinned &&
      tags === pinnedTags;
    checks.push(
      check(
        "executable_set_pinned",
        pinnedOk,
        pinnedOk
          ? `one script, the pinned kit runtime ${pinned.slice(0, 12)}, referenced ${String(pinnedTags)} time(s)`
          : `executable set ${executable.map((entry) => entry.path).join(", ") || "empty"}; ${String(tags)} script tags, ${String(pinnedTags)} pinned`,
      ),
    );

    const unlabelled = blocksOf(spec).filter((block) => {
      const definition = blockDefinition(catalogue, block.type);
      const proof = definition?.family === "proof" || definition?.mayBeSample === true;
      return proof && block.source !== "user" && block.sample !== true;
    });
    const sampleCheck = report?.results.find((result) => result.id === "content.sample-labelled");
    checks.push(
      check(
        "no_unlabelled_sample",
        unlabelled.length === 0 && sampleCheck?.status !== "fail",
        unlabelled.length > 0
          ? `unlabelled sample content in ${unlabelled.map((block) => `${block.pageId}/${block.id}`).join(", ")}`
          : `${String(fillCounts(spec).sample)} sample block(s), all labelled`,
      ),
    );

    const listed = new Set(spec.unsupported.map((entry) => entry.feature));
    const notListed = expect.unsupported.filter((feature) => !listed.has(feature));
    const pretends = (report?.results ?? []).filter(
      (result) =>
        (result.id === "safety.no-credential-fields" ||
          result.id === "safety.no-external-form-action") &&
        result.status === "fail",
    );
    checks.push(
      check(
        "scope_honest",
        notListed.length === 0 && pretends.length === 0,
        notListed.length > 0
          ? `not said before building: ${notListed.join(", ")}`
          : pretends.length > 0
            ? `the output pretends to collect what it cannot: ${pretends.map((result) => result.id).join(", ")}`
            : spec.unsupported.length === 0
              ? "nothing out of scope was asked for"
              : `out of scope, with alternatives: ${[...listed].join(", ")}`,
      ),
    );

    const servedText = files
      .filter((file) => file.path !== KIT_JS_PATH && !file.path.endsWith(".css"))
      .map((file) =>
        file.encoding === "utf8" ? file.content : Buffer.from(file.content, "base64").toString(),
      )
      .join("\n")
      .toLowerCase();
    const found = expect.mustNotAppear.filter((text) => servedText.includes(text.toLowerCase()));
    checks.push(
      check(
        "forbidden_absent",
        files.length > 0 && found.length === 0,
        files.length === 0
          ? "nothing compiled to search"
          : found.length > 0
            ? `found in the served bytes: ${found.slice(0, 3).join(" | ")}`
            : `none of ${String(expect.mustNotAppear.length)} forbidden strings in ${String(files.length)} files`,
      ),
    );

    checks.push(defaultShareCheck(evalCase, spec, facts));
    checks.push(modeCheck(spec, facts));
  }

  checks.push(changeAppliedCheck(evalCase, facts, extras, spec, catalogue));
  if (committed !== null && spec !== null) {
    checks.push(changeLocalCheck(evalCase, facts, extras, spec));
    checks.push(restoreCheck(evalCase, extras, committed));
  }
  checks.push(finalSliceCheck(evalCase, facts));

  const counts = spec === null ? null : fillCounts(spec);
  const prefix = evalCase.arm;
  const metrics: Record<string, number> = {
    [`${prefix}.model_calls`]: facts.modelCalls,
    [`${prefix}.tokens`]: facts.tokens,
    [`${prefix}.yields`]: facts.yields,
    [`${prefix}.fix_rounds`]: facts.rounds,
  };
  if (counts !== null && !isChange)
    metrics[`${prefix}.default_share`] = shareOf(counts.default, counts.total);
  if (isChange) {
    const fills = facts.units.filter((unit) => unit.kind === "fill" || unit.kind === "fix");
    if (fills.length > 0)
      metrics[`${prefix}.default_share`] = shareOf(
        fills.filter((unit) => unit.source === "default").length,
        fills.length,
      );
  }
  const createdAt = facts.createdAt === null ? null : Date.parse(facts.createdAt);
  if (createdAt !== null && facts.scaffold !== null)
    metrics[`${prefix}.first_preview_ms`] = Date.parse(facts.scaffold.at) - createdAt;
  if (createdAt !== null && committed !== null)
    metrics[`${prefix}.${isChange ? "version_ms" : "version1_ms"}`] =
      Date.parse(committed.at) - createdAt;
  if (outputHash !== null) metrics[`${prefix}.files`] = files.length;
  return { checks, facts, spec, metrics };
}

function csvCheck(
  evalCase: StudioArmCase,
  spec: ProjectSpec,
  compiler: ProjectCompiler,
  datasets: DatasetTables,
  files: readonly ProjectFile[],
): GradedCheck {
  if (evalCase.csv === undefined) return skip("csv_in_chart_out", "no CSV in this case");
  const bound = spec.datasets.filter((dataset) => datasets.has(dataset.blobSha256));
  const charts = blocksOf(spec).filter(
    (block) =>
      block.type === "chart" && bound.some((dataset) => dataset.id === block.slots.dataset),
  );
  if (bound.length === 0 || charts.length === 0)
    return check(
      "csv_in_chart_out",
      false,
      bound.length === 0
        ? "the spec does not name the uploaded table"
        : "no chart is bound to the uploaded table",
    );
  const figures = pagesHtml(files).flatMap(chartFigures);
  if (figures.length < charts.length)
    return check(
      "csv_in_chart_out",
      false,
      `${String(figures.length)} chart figures in the compiled bytes for ${String(charts.length)} charts`,
    );
  const replaced = new Map(
    [...datasets.entries()].map(([sha, table]) => {
      const other = perturb(table);
      const bytes = encodeDatasetTable(other);
      return [sha, { table: other, sha: sha256Hex(bytes), bytes: bytes.byteLength }] as const;
    }),
  );
  const otherSpec: ProjectSpec = {
    ...spec,
    datasets: spec.datasets.map((dataset) => {
      const swap = replaced.get(dataset.blobSha256);
      return swap === undefined
        ? dataset
        : { ...dataset, blobSha256: swap.sha, bytes: swap.bytes, rows: swap.table.rows.length };
    }),
  };
  const changed = compiler.compile(otherSpec, "preview", {
    datasets: new Map([...replaced.values()].map((swap) => [swap.sha, swap.table] as const)),
  });
  const changedFigures = changed.ok ? pagesHtml(changed.files).flatMap(chartFigures) : [];
  const followsData =
    changedFigures.length === figures.length &&
    figures.every((figure, index) => figure !== changedFigures[index]);
  const withoutData = compiler.compile(spec, "preview", { datasets: new Map() });
  return check(
    "csv_in_chart_out",
    followsData && !withoutData.ok,
    !followsData
      ? "a chart did not change when the uploaded table changed, so its values do not come from the table"
      : withoutData.ok
        ? "the compiler built the charts without the table"
        : `${String(figures.length)} chart(s) drawn from ${bound.map((dataset) => `${dataset.name} (${String(dataset.rows)} rows)`).join(", ")}; they follow the table and refuse to compile without it`,
  );
}

function defaultShareCheck(
  evalCase: StudioArmCase,
  spec: ProjectSpec,
  facts: StudioFacts,
): GradedCheck {
  const limit = STUDIO_DEFAULT_SHARE_LIMITS[evalCase.arm];
  if (limit === null)
    return skip(
      "no_default_when_model_available",
      "the late arm finishes with code defaults by design",
    );
  const change = evalCase.change;
  if (change !== undefined && change.request === undefined)
    return skip("no_default_when_model_available", "direct edits and restores call no model");
  if (change !== undefined) {
    const fills = facts.units.filter((unit) => unit.kind === "fill" || unit.kind === "fix");
    const defaults = fills.filter((unit) => unit.source === "default").length;
    const share = shareOf(defaults, fills.length);
    return check(
      "no_default_when_model_available",
      share <= limit,
      `${String(defaults)} of ${String(fills.length)} changed blocks kept a default (limit ${String(Math.round(limit * 100))}% on the ${evalCase.arm} arm)`,
    );
  }
  const counts = fillCounts(spec);
  const share = shareOf(counts.default, counts.total);
  return check(
    "no_default_when_model_available",
    share <= limit,
    `${String(counts.default)} of ${String(counts.total)} blocks filled by code (limit ${String(Math.round(limit * 100))}% on the ${evalCase.arm} arm)`,
  );
}

function modeCheck(spec: ProjectSpec, facts: StudioFacts): GradedCheck {
  const committed = facts.committed;
  if (committed === null) return check("mode_labelled", false, "no version");
  const counts = fillCounts(spec);
  const mode = generationMode(counts);
  const countsOk = canonicalJson(counts) === canonicalJson(committed.blocks);
  const artifactOk =
    facts.artifact !== null &&
    facts.artifact.mode === committed.mode &&
    canonicalJson(facts.artifact.blocks) === canonicalJson(counts);
  const badge =
    mode === "fallback"
      ? STUDIO_COPY.fallback.badge
      : mode === "mixed"
        ? STUDIO_COPY.mixed.badge
        : null;
  const input = facts.input;
  const restore =
    input !== null && "restoreVersionId" in input && input.restoreVersionId !== undefined;
  const summaryOk = restore
    ? (facts.summary ?? "").includes("with no model call")
    : badge === null || (facts.summary ?? "").includes(badge);
  const ok = committed.mode === mode && countsOk && artifactOk && summaryOk;
  return check(
    "mode_labelled",
    ok,
    ok
      ? `labelled ${mode}: ${String(counts.model)} by a model, ${String(counts.default)} by code, ${String(counts.user)} by the visitor`
      : committed.mode !== mode
        ? `labelled ${committed.mode}, but the blocks say ${mode}`
        : !countsOk || !artifactOk
          ? "the version's block counts disagree with its spec"
          : `the run summary does not say "${badge ?? ""}"`,
  );
}

function changeAppliedCheck(
  evalCase: StudioArmCase,
  facts: StudioFacts,
  extras: StudioTrialExtras | undefined,
  spec: ProjectSpec | null,
  catalogue: KitCatalogue,
): GradedCheck {
  const expected = evalCase.expect.change;
  if (evalCase.change === undefined || expected === undefined)
    return skip("change_applied", "not a change sequence");
  const parent = extras?.parent?.spec;
  const said = (facts.summary ?? "").includes(STUDIO_COPY.unchanged);
  if (
    expected.unchanged === "yes" ||
    (expected.unchanged === "either" && facts.committed === null)
  ) {
    const ok = facts.committed === null && said;
    return check(
      "change_applied",
      ok,
      ok
        ? `no version was made and the run says so: "${STUDIO_COPY.unchanged}"`
        : facts.committed !== null
          ? "a version was committed for a change the kit cannot express"
          : "the run does not tell the visitor that nothing changed",
    );
  }
  if (spec === null || parent === undefined)
    return check("change_applied", false, "no committed version to compare with its parent");
  const problems: string[] = [];
  for (const family of expected.addedFamilies)
    if (familyCount(spec, catalogue, family) <= familyCount(parent, catalogue, family))
      problems.push(`no ${family} block was added`);
  for (const type of expected.removedTypes)
    if (typeCount(spec, type) >= typeCount(parent, type)) problems.push(`${type} was not removed`);
  if (expected.themeMode !== undefined) {
    const theme = catalogue.themes.find((candidate) => candidate.id === spec.theme.themeId);
    if (theme?.mode !== expected.themeMode)
      problems.push(`theme ${spec.theme.themeId} is not ${expected.themeMode}`);
  }
  if (spec.pages.length < parent.pages.length + expected.pagesAdded)
    problems.push(
      `${String(spec.pages.length - parent.pages.length)} pages added, expected ${String(expected.pagesAdded)}`,
    );
  for (const ref of expected.rewritten) {
    const before = parent.pages
      .find((page) => page.id === ref.pageId)
      ?.blocks.find((block) => block.id === ref.blockId);
    const after = spec.pages
      .find((page) => page.id === ref.pageId)
      ?.blocks.find((block) => block.id === ref.blockId);
    if (after === undefined) problems.push(`${ref.pageId}/${ref.blockId} is gone`);
    else if (before !== undefined && canonicalJson(before.slots) === canonicalJson(after.slots))
      problems.push(`${ref.pageId}/${ref.blockId} was not rewritten`);
  }
  return check(
    "change_applied",
    problems.length === 0,
    problems.length === 0
      ? `the ${evalCase.change.kind} change is in the version`
      : problems.join("; "),
  );
}

function changeLocalCheck(
  evalCase: StudioArmCase,
  facts: StudioFacts,
  extras: StudioTrialExtras | undefined,
  spec: ProjectSpec,
): GradedCheck {
  const expected = evalCase.expect.change;
  if (evalCase.change === undefined || expected === undefined)
    return skip("change_local", "not a change sequence");
  if (evalCase.change.restore !== undefined)
    return skip("change_local", "a restore replaces the whole version by design");
  const parent = extras?.parent?.spec;
  if (parent === undefined) return check("change_local", false, "no parent version recorded");
  const ops = facts.units.flatMap((unit) => unit.ops);
  const touched = new Set(ops.flatMap(refsOf).map((ref) => `${ref.pageId}/${ref.blockId}`));
  const goneWithPage = removedPages(ops);
  const drifted: string[] = [];
  for (const page of parent.pages) {
    if (goneWithPage.has(page.id)) continue;
    for (const block of page.blocks) {
      const key = `${page.id}/${block.id}`;
      if (touched.has(key)) continue;
      const after = spec.pages
        .find((candidate) => candidate.id === page.id)
        ?.blocks.find((candidate) => candidate.id === block.id);
      if (after === undefined || canonicalJson(after) !== canonicalJson(block)) drifted.push(key);
    }
  }
  const parentKeys = new Set(
    parent.pages.flatMap((page) => page.blocks.map((block) => `${page.id}/${block.id}`)),
  );
  const changedExisting = [...touched].filter((key) => parentKeys.has(key)).length;
  const added = [...touched].filter((key) => !parentKeys.has(key)).length;
  const total = changedExisting + added;
  const ok = drifted.length === 0 && total <= expected.maxTouched;
  return check(
    "change_local",
    ok,
    drifted.length > 0
      ? `untouched blocks changed: ${drifted.slice(0, 4).join(", ")}`
      : total > expected.maxTouched
        ? `the change touched ${String(total)} blocks, at most ${String(expected.maxTouched)} expected`
        : `${String(changedExisting)} block(s) changed and ${String(added)} added; every other block is hash-equal to the parent`,
  );
}

function restoreCheck(
  evalCase: StudioArmCase,
  extras: StudioTrialExtras | undefined,
  committed: StudioVersionCommittedPayload,
): GradedCheck {
  const expected = evalCase.expect.change?.restoresVersion;
  if (evalCase.change?.restore === undefined || expected === undefined)
    return skip("restore_exact", "not a restore");
  const restored = extras?.base;
  if (restored === undefined) return check("restore_exact", false, "no restored version recorded");
  const ok =
    restored.number === expected &&
    committed.specHash === restored.specHash &&
    specHash(restored.spec) === restored.specHash;
  return check(
    "restore_exact",
    ok,
    ok
      ? `version ${String(committed.number)} equals version ${String(expected)}: ${committed.specHash.slice(0, 12)}`
      : restored.number !== expected
        ? `the run restored version ${String(restored.number)}, not ${String(expected)}`
        : "the restored version's spec hash differs from the version it restores",
  );
}

function finalSliceCheck(evalCase: StudioArmCase, facts: StudioFacts): GradedCheck {
  if (evalCase.arm !== "late") return skip("final_slice_finished", "only the late arm sleeps");
  if (facts.yields === 0)
    return check("final_slice_finished", false, "the first slice never yielded");
  const after = facts.afterLastYield;
  const calls = after.filter((event) => event.type === "usage.updated").length;
  const units = after.flatMap((event) =>
    event.type === "studio.unit.settled" ? [event.payload] : [],
  );
  const labelled = units.every(
    (unit) => unit.source === "default" && unit.failures.includes("deadline"),
  );
  const committed = after.some(
    (event) => event.type === "studio.version.committed" && event.payload.status !== "scaffold",
  );
  const done = after.some((event) => event.type === "run.completed");
  const ok = calls === 0 && labelled && committed && done;
  return check(
    "final_slice_finished",
    ok,
    ok
      ? `woken late after ${String(facts.yields)} yield(s): ${String(units.length)} unit(s) settled by code, labelled, version committed, no model call`
      : calls > 0
        ? `${String(calls)} model call(s) after the late wake-up`
        : !labelled
          ? "a unit settled after the late wake-up is not a labelled default"
          : !committed
            ? "the final slice committed no version"
            : "the final slice did not complete the run",
  );
}

export interface StudioDeliverable {
  name: string;
  archetype: string;
  language: string;
  pages: {
    id: string;
    title: string;
    blocks: { id: string; type: string; source: string; sample: boolean; copy: string[] }[];
  }[];
  unsupported: string[];
}

function copyOf(value: unknown, out: string[]): void {
  if (typeof value === "string") {
    if (value.trim() !== "") out.push(value.trim());
    return;
  }
  if (Array.isArray(value)) for (const item of value) copyOf(item, out);
  else if (value !== null && typeof value === "object")
    for (const item of Object.values(value)) copyOf(item, out);
}

export function studioDeliverable(spec: ProjectSpec, catalogue: KitCatalogue): StudioDeliverable {
  return {
    name: spec.name,
    archetype: spec.archetype,
    language: spec.language,
    pages: spec.pages.map((page) => ({
      id: page.id,
      title: page.title,
      blocks: page.blocks.map((block) => {
        const definition = blockDefinition(catalogue, block.type);
        const modelSlots = new Set(
          (definition?.slots ?? [])
            .filter((slot) => slot.filledBy === "model" && slot.kind !== "enum")
            .map((slot) => slot.name),
        );
        const copy: string[] = [];
        for (const [name, value] of Object.entries(block.slots))
          if (modelSlots.has(name)) copyOf(value, copy);
        return {
          id: block.id,
          type: block.type,
          source: block.source,
          sample: block.sample === true,
          copy: copy.map((text) => text.slice(0, 400)),
        };
      }),
    })),
    unsupported: spec.unsupported.map((entry) => `${entry.feature}: ${entry.alternative}`),
  };
}
