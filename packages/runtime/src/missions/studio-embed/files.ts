import {
  loadDatasetTables,
  servedFiles,
  type BuildFile,
  type CodeProjectStore,
  type EmbedFilesResult,
  type ProjectCompiler,
  type ProjectFile,
  type StudioEmbedMissionDeps,
  type StudioStore,
} from "@delegate/studio";
import { embedOutputHash, sha256Hex } from "@delegate/studio/node";

export interface EmbedFileSources {
  studio?: StudioStore;
  compiler?: ProjectCompiler;
  code?: CodeProjectStore;
}

const STATIC_TEMPLATES: ReadonlySet<string> = new Set(["vite-react"]);
const BUILT_CODE_STATUSES: ReadonlySet<string> = new Set(["verified", "partial"]);

function toBuildFile(file: ProjectFile): BuildFile {
  const bytes =
    file.encoding === "utf8"
      ? new TextEncoder().encode(file.content)
      : new Uint8Array(Buffer.from(file.content, "base64"));
  return { path: file.path, mediaType: file.mediaType, bytes, sha256: file.sha256 };
}

function honest(files: readonly BuildFile[]): boolean {
  return files.every((file) => sha256Hex(file.bytes) === file.sha256);
}

async function kitFiles(
  studio: StudioStore,
  compiler: ProjectCompiler,
  projectId: string,
  versionId: string,
): Promise<EmbedFilesResult> {
  const version = await studio.getVersion(projectId, versionId);
  if (version === null) return { ok: false, refusal: "not_found" };
  if (version.status === "scaffold") return { ok: false, refusal: "not_built" };
  const datasets = await loadDatasetTables(version.spec, (sha256) =>
    studio.getBlob(projectId, sha256),
  );
  if (datasets.missing.length > 0) return { ok: false, refusal: "not_built" };
  const compiled = compiler.compile(version.spec, "preview", { datasets: datasets.tables });
  if (!compiled.ok) return { ok: false, refusal: "not_built" };
  const { manifest } = compiled;
  const sameKit = manifest.kitVersion === version.kitVersion;
  if (
    manifest.specHash !== version.specHash ||
    (sameKit && manifest.outputHash !== version.outputHash)
  )
    return { ok: false, refusal: "integrity" };
  const files = servedFiles(compiled.files).map(toBuildFile);
  if (!honest(files) || embedOutputHash(files) !== manifest.outputHash)
    return { ok: false, refusal: "integrity" };
  return { ok: true, files };
}

async function codeFiles(
  code: CodeProjectStore,
  projectId: string,
  versionId: string,
): Promise<EmbedFilesResult> {
  const project = await code.getProject(projectId);
  if (project === null) return { ok: false, refusal: "not_found" };
  if (!STATIC_TEMPLATES.has(project.templateId)) return { ok: false, refusal: "static_only" };
  const found = await code.getVersion(projectId, versionId);
  if (found === null) return { ok: false, refusal: "not_found" };
  const { buildHash, status } = found.version;
  if (buildHash === null || !BUILT_CODE_STATUSES.has(status))
    return { ok: false, refusal: "not_built" };
  const files = await code.readBuild(projectId, versionId);
  if (files === null || files.length === 0) return { ok: false, refusal: "not_built" };
  if (!honest(files) || embedOutputHash(files) !== buildHash)
    return { ok: false, refusal: "integrity" };
  return { ok: true, files };
}

export async function collectStaticBuild(
  sources: EmbedFileSources,
  projectId: string,
  versionId: string,
): Promise<EmbedFilesResult> {
  const { studio, compiler, code } = sources;
  if (studio !== undefined && compiler !== undefined) {
    const kit = await studio.getProject(projectId);
    if (kit !== null) return kitFiles(studio, compiler, projectId, versionId);
  }
  if (code !== undefined) return codeFiles(code, projectId, versionId);
  return { ok: false, refusal: "not_found" };
}

export function createEmbedFileCollector(
  sources: EmbedFileSources,
): StudioEmbedMissionDeps["files"] {
  return async (embed, versionId) => {
    if (embed.kind !== "static") return { ok: false, refusal: "static_only" };
    return collectStaticBuild(sources, embed.projectId, versionId);
  };
}
