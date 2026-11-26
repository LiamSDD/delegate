import { ShipPinnedFileSchema } from "@delegate/runtime";
import {
  CheckSummarySchema,
  EXPORT_AI_CONFIG_PATH,
  exportAiConfig,
  KitVersionSchema,
  Sha256Schema,
  STUDIO_COPY,
  type ProjectExporter,
  type ProjectFile,
  type ProjectManifest,
  type ProjectSpec,
  type VerificationReport,
  type Version,
} from "@delegate/studio";
import { exportHash, sha256Hex } from "@delegate/studio/node";
import { z } from "zod";

import { stackblitzForm } from "./stackblitz";
import { createStoredZip, type ZipEntry } from "./zip";

export const DELEGATE_EXPORT_PATH = "delegate.json";

export const DelegateExportManifestSchema = z.strictObject({
  v: z.literal(1),
  builtWith: z.literal("Delegate Studio"),
  projectId: z.uuid(),
  versionId: z.uuid(),
  versionNumber: z.number().int().nonnegative(),
  specHash: Sha256Schema,
  outputHash: Sha256Schema,
  exportHash: Sha256Schema,
  kitVersion: KitVersionSchema,
  versionKitVersion: KitVersionSchema,
  checks: z.strictObject({ gate: z.enum(["pass", "fail"]), summary: CheckSummarySchema }),
  files: z.array(ShipPinnedFileSchema).min(1).max(70),
});
export type DelegateExportManifest = z.infer<typeof DelegateExportManifestSchema>;

export interface ExportInput {
  projectName: string;
  spec: ProjectSpec;
  version: Version;
  files: readonly ProjectFile[];
  manifest: ProjectManifest;
  report: VerificationReport;
  gatewayOrigin: string;
}

export interface BuiltExport {
  fileName: string;
  zip: Uint8Array;
  manifest: DelegateExportManifest;
  entries: ZipEntry[];
}

export function exportFileName(projectName: string): string {
  const base = projectName
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60)
    .replace(/-+$/g, "");
  return `${base === "" ? "studio-site" : base}.zip`;
}

export function contentDisposition(fileName: string): string {
  const ascii = /^[a-z0-9][a-z0-9.-]{0,79}$/.test(fileName) ? fileName : "studio-site.zip";
  return `attachment; filename="${ascii}"`;
}

function fileBytes(file: Pick<ProjectFile, "content" | "encoding">): Uint8Array {
  return file.encoding === "base64"
    ? new Uint8Array(Buffer.from(file.content, "base64"))
    : new TextEncoder().encode(file.content);
}

export function usesAi(spec: Pick<ProjectSpec, "aiFeatures" | "assistant">): boolean {
  return spec.aiFeatures.length > 0 || spec.assistant.enabled;
}

export function delegateFilesSection(hasAi: boolean): string {
  return [
    "",
    "## Delegate files",
    "",
    `- \`${DELEGATE_EXPORT_PATH}\`: what was exported: the spec hash, the output hash of the files a browser loads, the export hash of this folder, the kit version, the check summary and the SHA-256 of every other file here.`,
    `- \`${EXPORT_AI_CONFIG_PATH}\`: where this copy's AI features send their questions. It has no key yet.`,
    "",
    ...(hasAi
      ? [
          "### Turn on AI features in this copy",
          "",
          "1. Decide where the site will live, for example `https://www.example.com`. A key answers only on the `https` origins you register for it, at most three.",
          "2. In Delegate Studio, open this project, go to the AI tab and create a key for that origin. The key is shown once; copy it.",
          `3. Open \`${EXPORT_AI_CONFIG_PATH}\`, replace \`null\` after \`"key"\` with the key in quotes, and upload the folder again.`,
          "",
          STUDIO_COPY.aiKeyFollowsHead,
          "",
        ]
      : [`This site declares no AI features, so \`${EXPORT_AI_CONFIG_PATH}\` is not used.`, ""]),
  ].join("\n");
}

function gatewayConfig(origin: string, projectId: string): string {
  let config;
  try {
    config = exportAiConfig({ origin, projectId });
  } catch {
    config = exportAiConfig({ origin: `https://${new URL(origin).host}`, projectId });
  }
  return `${JSON.stringify(config, null, 2)}\n`;
}

export function buildExport(input: ExportInput): BuiltExport {
  const hasAi = usesAi(input.spec);
  const entries: ZipEntry[] = input.files.map((file) => ({
    path: file.path,
    bytes:
      file.path === "README.md"
        ? new TextEncoder().encode(`${file.content.trimEnd()}\n${delegateFilesSection(hasAi)}`)
        : fileBytes(file),
  }));
  if (!entries.some((entry) => entry.path === "README.md"))
    entries.push({
      path: "README.md",
      bytes: new TextEncoder().encode(`# ${input.projectName}\n${delegateFilesSection(hasAi)}`),
    });
  entries.push({
    path: EXPORT_AI_CONFIG_PATH,
    bytes: new TextEncoder().encode(gatewayConfig(input.gatewayOrigin, input.version.projectId)),
  });
  const pinned = entries
    .map((entry) => ({
      path: entry.path,
      sha256: sha256Hex(entry.bytes),
      bytes: entry.bytes.byteLength,
    }))
    .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const manifest = DelegateExportManifestSchema.parse({
    v: 1,
    builtWith: "Delegate Studio",
    projectId: input.version.projectId,
    versionId: input.version.id,
    versionNumber: input.version.number,
    specHash: input.manifest.specHash,
    outputHash: input.manifest.outputHash,
    exportHash: exportHash(pinned),
    kitVersion: input.manifest.kitVersion,
    versionKitVersion: input.version.kitVersion,
    checks: { gate: input.report.gate, summary: input.report.summary },
    files: pinned,
  });
  entries.push({
    path: DELEGATE_EXPORT_PATH,
    bytes: new TextEncoder().encode(`${JSON.stringify(manifest, null, 2)}\n`),
  });
  entries.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  return {
    fileName: exportFileName(input.projectName),
    zip: createStoredZip(entries),
    manifest,
    entries,
  };
}

export function createProjectExporter(): ProjectExporter {
  return {
    zip(files, extra) {
      return createStoredZip(
        [...files, ...extra].map((file) => ({ path: file.path, bytes: fileBytes(file) })),
      );
    },
    stackblitz(files, project) {
      const form = stackblitzForm(files, project);
      return { action: form.action, fields: form.fields };
    },
  };
}
