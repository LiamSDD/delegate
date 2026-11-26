import { type ProjectFile } from "@delegate/studio";
import { sha256Hex } from "@delegate/studio/node";

import { type FileChange } from "../../github/app";
import {
  SHIP_FILE_PATH_PATTERN,
  STUDIO_SHIP_COPY,
  type ShipPinnedFile,
  type StudioShipVerdictArtifact,
} from "./schema";

const DIRECTORY_SEGMENT = /^[A-Za-z0-9][\w.-]{0,63}$/;

export function safeDirectory(directory: string): string | null {
  const segments = directory.split("/");
  if (segments.length === 0 || segments.length > 6) return null;
  for (const segment of segments) {
    if (!DIRECTORY_SEGMENT.test(segment)) return null;
    if (segment.toLowerCase() === ".github" || segment === "." || segment === "..") return null;
  }
  return segments.join("/");
}

export function repoPath(directory: string, file: string): string | null {
  const root = safeDirectory(directory);
  if (root === null || !SHIP_FILE_PATH_PATTERN.test(file)) return null;
  const path = `${root}/${file}`;
  const parts = path.split("/");
  if (
    parts.some((part) => part === "" || part === "." || part === ".." || /^\.github$/i.test(part))
  )
    return null;
  return path;
}

export function fileBytes(file: Pick<ProjectFile, "content" | "encoding">): Uint8Array {
  return file.encoding === "base64"
    ? new Uint8Array(Buffer.from(file.content, "base64"))
    : new TextEncoder().encode(file.content);
}

export type PinnedChanges =
  { ok: true; changes: FileChange[] } | { ok: false; reason: "missing" | "changed" | "path" };

export function pinnedChanges(input: {
  pinned: readonly ShipPinnedFile[];
  files: readonly ProjectFile[];
  directory: string;
}): PinnedChanges {
  const byPath = new Map(input.files.map((file) => [file.path, file]));
  const changes: FileChange[] = [];
  for (const pin of input.pinned) {
    const file = byPath.get(pin.path);
    if (file === undefined) return { ok: false, reason: "missing" };
    const bytes = fileBytes(file);
    if (sha256Hex(bytes) !== pin.sha256 || bytes.byteLength !== pin.bytes)
      return { ok: false, reason: "changed" };
    const path = repoPath(input.directory, pin.path);
    if (path === null) return { ok: false, reason: "path" };
    changes.push({ path, mode: "100644", content: bytes });
  }
  return { ok: true, changes };
}

function slugWords(text: string, max: number): string {
  const slug = text
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, max)
    .replace(/-+$/g, "");
  return slug === "" ? "site" : slug;
}

export function studioBranchName(projectName: string, runId: string): string {
  return `delegate/studio-${slugWords(projectName, 32)}-${runId.replace(/[^0-9a-f]/gi, "").slice(0, 8)}`;
}

export function studioCommitMessage(projectName: string, versionNumber: number): string {
  return `feat(site): add ${projectName.replace(/[\r\n]+/g, " ").slice(0, 60)} (Delegate Studio version ${String(versionNumber)})`;
}

function plain(text: string): string {
  return text
    .replace(/[\r\n]+/g, " ")
    .replace(/[<>`*_[\]|]/g, "")
    .slice(0, 120);
}

export function studioPullRequestTitle(projectName: string, versionNumber: number): string {
  return `Add ${plain(projectName)} (Delegate Studio version ${String(versionNumber)})`;
}

export function studioPullRequestBody(input: {
  projectName: string;
  directory: string;
  verdict: StudioShipVerdictArtifact;
  runId: string;
}): string {
  const { verdict } = input;
  const summary = verdict.checks.summary;
  const warnings = verdict.verdict.findings.filter((finding) => finding.severity === "warn");
  return [
    `Adds **${plain(input.projectName)}**, a static site with no dependencies and no build step, under \`${input.directory}/\`.`,
    "",
    "## Checks",
    "",
    `- Deterministic checks on these exact bytes: ${String(summary.passed)} passed, ${String(summary.failed)} failed, ${String(summary.warned)} warnings, ${String(summary.skipped)} skipped (gate: ${verdict.checks.gate}).`,
    `- Publish gate version ${String(verdict.verdict.gateVersion)}: ${verdict.verdict.allowed ? "allowed" : "blocked"}, ${String(warnings.length)} warning${warnings.length === 1 ? "" : "s"}.`,
    ...warnings.slice(0, 10).map((finding) => `  - ${finding.rule}: ${plain(finding.detail)}`),
    "",
    "## Pinned bytes",
    "",
    `Every file below was approved by its author before this pull request was opened; the commit holds exactly these bytes.`,
    "",
    `- Spec hash: \`${verdict.specHash}\``,
    `- Output hash: \`${verdict.outputHash}\``,
    `- Kit version: \`${verdict.kitVersion}\``,
    "",
    "| File | SHA-256 | Bytes |",
    "|---|---|---|",
    ...verdict.files.map(
      (file) =>
        `| \`${input.directory}/${file.path}\` | \`${file.sha256}\` | ${String(file.bytes)} |`,
    ),
    "",
    `${STUDIO_SHIP_COPY.builtWith} (run \`${input.runId}\`).`,
    "",
  ].join("\n");
}
