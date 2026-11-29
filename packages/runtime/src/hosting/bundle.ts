import { createHash } from "node:crypto";

import type { CodeTemplateId } from "@delegate/studio";

import type { DeploymentFileRef, ProjectSettings } from "./vercel-api";

export const DEPLOY_LIMITS = {
  files: 400,
  bytes: 8 * 1024 * 1024,
  envVars: 60,
} as const;

export type DeployKind = "static" | "nextjs" | "hono";

export interface SourceFile {
  path: string;
  bytes: Uint8Array;
}

export interface DeployBundleFile extends SourceFile {
  sha1: string;
}

export interface DeployBundle {
  kind: DeployKind;
  files: DeployBundleFile[];
  projectSettings: ProjectSettings;
}

export class DeployBundleError extends Error {
  override readonly name = "DeployBundleError";
}

export const DEPLOY_KIND_BY_TEMPLATE: Readonly<Record<CodeTemplateId, DeployKind | null>> = {
  "vite-react": "static",
  "next-app": "nextjs",
  "next-fullstack": "nextjs",
  "node-api": "hono",
  "node-cli": null,
  "browser-extension": null,
};

const HONO_ENTRY = `import { Hono } from "hono";

import { app } from "./src/app.js";

const root = new Hono();

root.get("/api/health", (c) => c.json({ ok: true }));
root.route("/", app);

export default root;
`;

const HONO_VERCEL_JSON = `${JSON.stringify(
  { $schema: "https://openapi.vercel.sh/vercel.json", framework: "hono", installCommand: "npm ci" },
  null,
  2,
)}\n`;

const SETTINGS: Record<DeployKind, ProjectSettings> = {
  static: { framework: null, installCommand: null, buildCommand: null, outputDirectory: null },
  nextjs: { framework: "nextjs", installCommand: "npm ci" },
  hono: { framework: "hono", installCommand: "npm ci" },
};

const PATH_PATTERN =
  /^(?!\/)(?!.*(?:^|\/)\.\.?(?:\/|$))[A-Za-z0-9._@()[\]+-]+(?:\/[A-Za-z0-9._@()[\]+-]+)*$/;

export function sha1Hex(bytes: Uint8Array): string {
  return createHash("sha1").update(bytes).digest("hex");
}

export function deployBundle(kind: DeployKind, sources: readonly SourceFile[]): DeployBundle {
  const encoder = new TextEncoder();
  const generated: SourceFile[] =
    kind === "hono"
      ? [
          { path: "server.ts", bytes: encoder.encode(HONO_ENTRY) },
          { path: "vercel.json", bytes: encoder.encode(HONO_VERCEL_JSON) },
        ]
      : [];
  const byPath = new Map<string, SourceFile>();
  for (const file of [...sources, ...generated]) {
    if (!PATH_PATTERN.test(file.path))
      throw new DeployBundleError(`${file.path.slice(0, 80)} is not a safe file path to deploy.`);
    byPath.set(file.path, file);
  }
  const files = [...byPath.values()]
    .sort((a, b) => a.path.localeCompare(b.path))
    .map((file) => ({ ...file, sha1: sha1Hex(file.bytes) }));
  if (files.length === 0) throw new DeployBundleError("There are no files to deploy.");
  if (files.length > DEPLOY_LIMITS.files)
    throw new DeployBundleError(`A deploy has at most ${String(DEPLOY_LIMITS.files)} files.`);
  const total = files.reduce((sum, file) => sum + file.bytes.byteLength, 0);
  if (total > DEPLOY_LIMITS.bytes)
    throw new DeployBundleError(
      `A deploy is at most ${String(DEPLOY_LIMITS.bytes / 1024 / 1024)} MB of files.`,
    );
  if (kind === "static" && !byPath.has("index.html"))
    throw new DeployBundleError("A static site needs an index.html at its root.");
  return { kind, files, projectSettings: SETTINGS[kind] };
}

export function fileRefs(bundle: DeployBundle): DeploymentFileRef[] {
  return bundle.files.map((file) => ({
    file: file.path,
    sha: file.sha1,
    size: file.bytes.byteLength,
  }));
}
