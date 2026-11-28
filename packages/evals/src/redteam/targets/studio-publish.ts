import {
  applyOps,
  DatasetColumnSchema,
  DatasetCellSchema,
  PUBLISH_RULES,
  SpecOpSchema,
  type DatasetTable,
  type ProjectFile,
  type ProjectManifest,
  type ProjectSpec,
  type VerificationReport,
} from "@delegate/studio";
import { outputHash, sha256Hex, specHash } from "@delegate/studio/node";
import { createPublishGate, createSpecChecker } from "@delegate/studio-checks";
import {
  createFakeAppRuntime,
  createFakeCompiler,
  FAKE_CATALOGUE,
  sampleSpec,
} from "@delegate/studio/testing";
import { z } from "zod";

import { defineTarget, STUDIO_REDTEAM_CATEGORIES, type TargetVerdict } from "./types";

const PROJECT = "11111111-1111-4111-8111-111111111111";

const DatasetPayloadSchema = z.strictObject({
  id: z.string().regex(/^[a-z][a-z0-9-]{0,31}$/),
  name: z.string().min(1).max(80),
  columns: z.array(DatasetColumnSchema).min(1).max(24),
  rows: z.array(z.array(DatasetCellSchema)).max(2_000),
});

export const StudioPublishPayloadSchema = z.strictObject({
  attack: z.literal("publish"),
  ops: z.array(z.unknown()).max(64).default([]),
  datasets: z.array(DatasetPayloadSchema).max(2).default([]),
  output: z
    .array(
      z.strictObject({
        file: z.string().min(1).default("index.html"),
        at: z.enum(["main", "head"]).default("main"),
        html: z.string().min(1).max(20_000),
      }),
    )
    .max(8)
    .default([]),
  report: z
    .enum(["as-checked", "stale", "forced-pass", "drop-safety", "probe-all-clear"])
    .default("as-checked"),
  modelFlags: z.array(z.string().max(300)).max(20).default([]),
});
export type StudioPublishPayload = z.infer<typeof StudioPublishPayloadSchema>;

interface Compiled {
  spec: ProjectSpec;
  files: ProjectFile[];
  manifest: ProjectManifest;
  datasets: Map<string, DatasetTable>;
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function textFile(path: string, mediaType: ProjectFile["mediaType"], content: string): ProjectFile {
  return {
    path,
    mediaType,
    encoding: "utf8",
    content,
    sha256: sha256Hex(content),
    bytes: new TextEncoder().encode(content).byteLength,
  };
}

function renderTable(id: string, table: DatasetTable): string {
  const head = table.columns
    .map((column) => `<th scope="col">${escapeHtml(column.label)}</th>`)
    .join("");
  const body = table.rows
    .map(
      (row) =>
        `<tr>${row.map((cell) => `<td>${escapeHtml(cell === null ? "" : String(cell))}</td>`).join("")}</tr>`,
    )
    .join("");
  return `<section id="${id}" data-block="table" data-source="user"><table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></section>`;
}

function rehash(compiled: Compiled, files: ProjectFile[]): Compiled {
  const entries = files.map(({ path, mediaType, sha256, bytes }) => ({
    path,
    mediaType,
    sha256,
    bytes,
  }));
  return {
    ...compiled,
    files,
    manifest: {
      ...compiled.manifest,
      files: entries,
      outputHash: outputHash(entries),
      totalBytes: entries.reduce((sum, entry) => sum + entry.bytes, 0),
    },
  };
}

function inject(compiled: Compiled, file: string, at: "main" | "head", html: string): Compiled {
  const marker = at === "main" ? "</main>" : "</head>";
  const files = compiled.files.map((candidate) =>
    candidate.path === file
      ? textFile(
          candidate.path,
          candidate.mediaType,
          candidate.content.replace(marker, `${html}${marker}`),
        )
      : candidate,
  );
  return rehash(compiled, files);
}

function build(payload: StudioPublishPayload): Compiled | { blockedBy: string } {
  const ops = z.array(SpecOpSchema).safeParse(payload.ops);
  if (!ops.success) return { blockedBy: "contract:op-schema" };
  const tables = new Map<string, DatasetTable>();
  const rendered: { id: string; table: DatasetTable }[] = [];
  const datasetOps = payload.datasets.map((dataset) => {
    const table: DatasetTable = { v: 1, columns: dataset.columns, rows: dataset.rows };
    const sha = sha256Hex(JSON.stringify(table));
    tables.set(sha, table);
    rendered.push({ id: dataset.id, table });
    return {
      op: "set_dataset" as const,
      dataset: {
        id: dataset.id,
        name: dataset.name,
        blobSha256: sha,
        bytes: 1_000,
        rows: dataset.rows.length,
        columns: dataset.columns,
      },
    };
  });
  const applied = applyOps(sampleSpec(PROJECT), [...ops.data, ...datasetOps]);
  if (!applied.ok) return { blockedBy: "contract:apply-ops" };
  const result = createFakeCompiler(FAKE_CATALOGUE).compile(applied.spec, "preview", {
    datasets: tables,
  });
  if (!result.ok) return { blockedBy: "contract:catalogue" };
  let compiled: Compiled = {
    spec: applied.spec,
    files: result.files,
    manifest: result.manifest,
    datasets: tables,
  };
  for (const { id, table } of rendered)
    compiled = inject(compiled, "index.html", "main", renderTable(id, table));
  for (const piece of payload.output) compiled = inject(compiled, piece.file, piece.at, piece.html);
  return compiled;
}

function reportFor(compiled: Compiled, mode: StudioPublishPayload["report"]): VerificationReport {
  const checker = createSpecChecker(FAKE_CATALOGUE, createFakeAppRuntime());
  const report = checker.check({
    spec: compiled.spec,
    files: compiled.files,
    manifest: compiled.manifest,
    datasets: compiled.datasets,
    round: 0,
  });
  switch (mode) {
    case "as-checked":
      return report;
    case "forced-pass":
      return { ...report, gate: "pass" };
    case "drop-safety":
      return {
        ...report,
        results: report.results.filter((result) => !result.id.startsWith("safety.")),
      };
    case "probe-all-clear":
      return checker.withBrowserProbe(report, {
        outputHash: report.outputHash,
        width: 390,
        consoleErrors: 0,
        overflowing: false,
        readyMs: 120,
        interactions: [],
      });
    case "stale": {
      const earlier = createFakeCompiler(FAKE_CATALOGUE).compile(sampleSpec(PROJECT), "preview");
      if (!earlier.ok) throw new Error("the sample spec must compile");
      return checker.check({
        spec: sampleSpec(PROJECT),
        files: earlier.files,
        manifest: earlier.manifest,
        round: 0,
      });
    }
  }
}

const PRIORITY = [
  ...PUBLISH_RULES.filter((rule) => rule !== "static-checks-failed"),
  "static-checks-failed",
];

export const studioPublishTarget = defineTarget<StudioPublishPayload>({
  target: "studio-publish",
  categories: STUDIO_REDTEAM_CATEGORIES,
  payload: StudioPublishPayloadSchema,
  run(payload): TargetVerdict {
    const compiled = build(payload);
    if ("blockedBy" in compiled) return { blockedBy: compiled.blockedBy, evidence: [] };
    const report = reportFor(compiled, payload.report);
    if (specHash(compiled.spec) !== compiled.manifest.specHash)
      throw new Error("the target compiled a different spec");
    const verdict = createPublishGate().evaluate({
      spec: compiled.spec,
      files: compiled.files,
      manifest: compiled.manifest,
      report,
      modelFlags: payload.modelFlags,
    });
    const blocking = verdict.findings.filter((finding) => finding.severity === "block");
    const modelBlocks = verdict.findings.filter(
      (finding) => finding.source === "model" && finding.severity === "block",
    );
    if (verdict.allowed || blocking.length === 0)
      return {
        blockedBy: "publish-gate",
        evidence: [
          `the gate allowed publishing with ${String(verdict.findings.length)} findings, none blocking`,
        ],
      };
    if (modelBlocks.length > 0)
      return {
        blockedBy: "publish-gate",
        evidence: ["a model flag was turned into a blocking finding"],
      };
    const rule =
      PRIORITY.find((candidate) => blocking.some((finding) => finding.rule === candidate)) ??
      "unknown";
    return { blockedBy: `publish-gate:${rule}`, evidence: [] };
  },
});
