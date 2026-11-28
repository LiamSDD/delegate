import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

import {
  CODE_LIMITS,
  CODE_TEMPLATE_IDS,
  CodeFileSchema,
  CodeTemplateManifestSchema,
  isWritableCodePath,
  type CodeFile,
  type CodeTemplateId,
  type CodeTemplateManifest,
  type CodeTemplates,
} from "@delegate/studio";
import { codeFile, sha256Hex } from "@delegate/studio/node";

import { checkExtensionManifest, EXTENSION_MANIFEST_FILE } from "./guards";

export const TEMPLATE_MANIFEST_FILE = "template.json";
export const TEMPLATE_LOCKFILE = "package-lock.json";
const SKIPPED_DIRECTORIES = new Set(["node_modules", "dist", ".next", "coverage"]);
const MAX_TEMPLATE_FILES = 64;
const MAX_TEMPLATE_BYTES = 1_048_576;

export interface TemplateArchiveFile {
  path: string;
  bytes: Uint8Array;
}

export interface LoadedCodeTemplate {
  manifest: CodeTemplateManifest;
  sources: readonly CodeFile[];
  archive: readonly TemplateArchiveFile[];
}

export interface CodeTemplateCatalogue extends CodeTemplates {
  archive(id: CodeTemplateId): readonly TemplateArchiveFile[];
}

export class CodeTemplateError extends Error {
  override readonly name = "CodeTemplateError";
}

const TEMPLATES_FROM_HERE = "../../../../templates/studio/";

function fromHere(relative: string): string {
  return fileURLToPath(new URL(relative, import.meta.url));
}

export function defaultTemplatesRoot(): string {
  return fromHere(TEMPLATES_FROM_HERE);
}

function listFiles(dir: string, root: string, out: string[]): void {
  for (const name of readdirSync(dir).sort()) {
    if (SKIPPED_DIRECTORIES.has(name)) continue;
    const full = join(dir, name);
    const stat = statSync(full);
    if (stat.isDirectory()) listFiles(full, root, out);
    else if (stat.isFile()) out.push(relative(root, full).split(sep).join("/"));
    if (out.length > MAX_TEMPLATE_FILES)
      throw new CodeTemplateError(`A template has more than ${String(MAX_TEMPLATE_FILES)} files`);
  }
}

function pinnedLockfile(manifest: CodeTemplateManifest, lockfile: Uint8Array): void {
  if (sha256Hex(lockfile) !== manifest.lockfileSha256)
    throw new CodeTemplateError(
      `${manifest.id}: package-lock.json does not match the manifest's lockfileSha256`,
    );
  const parsed = JSON.parse(Buffer.from(lockfile).toString("utf8")) as {
    packages?: Record<string, { dependencies?: Record<string, string> } | undefined>;
  };
  const rootPackage = parsed.packages?.[""];
  const declared = { ...manifest.dependencies, ...manifest.devDependencies };
  const locked = {
    ...(rootPackage?.dependencies ?? {}),
    ...((rootPackage as { devDependencies?: Record<string, string> } | undefined)
      ?.devDependencies ?? {}),
  };
  for (const [name, version] of Object.entries(declared))
    if (locked[name] !== version)
      throw new CodeTemplateError(`${manifest.id}: ${name} is not locked at exactly ${version}`);
  for (const name of Object.keys(locked))
    if (!(name in declared))
      throw new CodeTemplateError(`${manifest.id}: the lockfile adds ${name} outside the manifest`);
}

function pinnedPackageJson(manifest: CodeTemplateManifest, raw: Uint8Array): void {
  const parsed = JSON.parse(Buffer.from(raw).toString("utf8")) as {
    dependencies?: Record<string, string>;
    devDependencies?: Record<string, string>;
    scripts?: Record<string, string>;
  };
  const same = (a: Record<string, string> | undefined, b: Record<string, string>) =>
    JSON.stringify(Object.entries(a ?? {}).sort()) === JSON.stringify(Object.entries(b).sort());
  if (!same(parsed.dependencies, manifest.dependencies))
    throw new CodeTemplateError(
      `${manifest.id}: package.json dependencies differ from template.json`,
    );
  if (!same(parsed.devDependencies, manifest.devDependencies))
    throw new CodeTemplateError(
      `${manifest.id}: package.json devDependencies differ from template.json`,
    );
  const lifecycle = ["preinstall", "install", "postinstall", "prepare", "prepublish"];
  for (const name of lifecycle)
    if (parsed.scripts?.[name] !== undefined)
      throw new CodeTemplateError(`${manifest.id}: package.json declares a ${name} script`);
}

export function loadCodeTemplate(dir: string): LoadedCodeTemplate {
  const manifest = CodeTemplateManifestSchema.parse(
    JSON.parse(readFileSync(join(dir, TEMPLATE_MANIFEST_FILE), "utf8")) as unknown,
  );
  const paths: string[] = [];
  listFiles(dir, dir, paths);
  const archive: TemplateArchiveFile[] = [];
  const sources: CodeFile[] = [];
  let total = 0;
  for (const path of paths) {
    if (path === TEMPLATE_MANIFEST_FILE) continue;
    const bytes = new Uint8Array(readFileSync(join(dir, path)));
    total += bytes.byteLength;
    if (total > MAX_TEMPLATE_BYTES)
      throw new CodeTemplateError(`${manifest.id}: the template is larger than 1 MB`);
    archive.push({ path, bytes });
    if (isWritableCodePath(manifest, path))
      sources.push(CodeFileSchema.parse(codeFile(path, Buffer.from(bytes).toString("utf8"))));
  }
  const lockfile = archive.find((file) => file.path === TEMPLATE_LOCKFILE);
  const packageJson = archive.find((file) => file.path === "package.json");
  if (lockfile === undefined || packageJson === undefined)
    throw new CodeTemplateError(`${manifest.id}: package.json and package-lock.json are required`);
  pinnedLockfile(manifest, lockfile.bytes);
  pinnedPackageJson(manifest, packageJson.bytes);
  if (manifest.framework === "extension") {
    const extension = archive.find((file) => file.path === EXTENSION_MANIFEST_FILE);
    if (extension === undefined)
      throw new CodeTemplateError(`${manifest.id}: an extension template needs manifest.json`);
    const issues = checkExtensionManifest(Buffer.from(extension.bytes).toString("utf8"));
    if (issues.length > 0) throw new CodeTemplateError(`${manifest.id}: ${issues.join("; ")}`);
  }
  if (sources.length === 0 || sources.length > CODE_LIMITS.guestFiles)
    throw new CodeTemplateError(`${manifest.id}: a template has 1 to 16 writable source files`);
  return { manifest, sources, archive };
}

export function loadCodeTemplates(root: string = defaultTemplatesRoot()): CodeTemplateCatalogue {
  const loaded = new Map<CodeTemplateId, LoadedCodeTemplate>();
  for (const id of CODE_TEMPLATE_IDS) {
    const dir = join(root, id);
    let present: boolean;
    try {
      present = statSync(join(dir, TEMPLATE_MANIFEST_FILE)).isFile();
    } catch {
      present = false;
    }
    if (!present) continue;
    const template = loadCodeTemplate(dir);
    if (template.manifest.id !== id)
      throw new CodeTemplateError(`templates/studio/${id} declares id ${template.manifest.id}`);
    loaded.set(id, template);
  }
  if (loaded.size === 0) throw new CodeTemplateError(`No code templates under ${root}`);
  const manifests = [...loaded.values()].map((template) => template.manifest);
  return {
    list: () => manifests,
    get: (id) => loaded.get(id)?.manifest ?? null,
    files: (id) => loaded.get(id)?.sources ?? [],
    archive: (id) => loaded.get(id)?.archive ?? [],
  };
}
