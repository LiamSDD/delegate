import {
  ASSETS_DIRECTORY,
  CODE_LIMITS,
  EXTENSION_PERMISSIONS,
  ExtensionManifestSchema,
  FILE_PATH_PATTERN,
  SECRET_LITERAL_PATTERNS,
  isWritableCodePath,
  type BuildFile,
  type CodeLimits,
  type CodeTemplateId,
  type CodeTemplateManifest,
} from "@delegate/studio";

const IMPORT_SPECIFIER =
  /(?:^|[\s;}])(?:import|export)\s[^'"`;]*?from\s*(['"`])(?<from>[^'"`]+)\1|(?:^|[\s;(=])import\s*(['"`])(?<bare>[^'"`]+)\3|import\s*\(\s*(?<dynamic>[^)]*)\)|require\s*\(\s*(?<required>[^)]*)\)/gm;

const PROCESS_ISSUE = "reads process (environment, argv or exit)";
const PROCESS_ACCESS = /\bprocess\s*(?:\.\s*(?<member>[A-Za-z_$][\w$]*)|(?<computed>\[))/g;
const ENV_ACCESS = /^\s*\.\s*(?<name>[A-Z][A-Z0-9_]{0,99})\b/;
const ENV_NAME = /^[A-Z][A-Z0-9_]{0,99}$/;
const USE_CLIENT = /^\s*(?:\/\/[^\n]*\n\s*|\/\*[\s\S]*?\*\/\s*)*["']use client["']/;

const FORBIDDEN_SOURCE: readonly { pattern: RegExp; issue: string }[] = [
  {
    pattern: /\bglobalThis\s*(?:\.|\[)\s*['"]?process\b/,
    issue: "reads process through globalThis",
  },
  { pattern: /\bimport\.meta\.env\b/, issue: "reads build-time environment variables" },
  { pattern: /\beval\s*\(/, issue: "calls eval" },
  { pattern: /\bnew\s+Function\s*\(/, issue: "builds a function from a string" },
  { pattern: /\bdocument\.cookie\b/, issue: "reads or writes cookies" },
  { pattern: /\bdangerouslySetInnerHTML\b/, issue: "injects raw HTML" },
];

const BUILTIN_MODULES = new Set([
  "assert",
  "buffer",
  "child_process",
  "cluster",
  "crypto",
  "dgram",
  "dns",
  "fs",
  "http",
  "http2",
  "https",
  "module",
  "net",
  "os",
  "path",
  "perf_hooks",
  "process",
  "readline",
  "stream",
  "tls",
  "url",
  "util",
  "v8",
  "vm",
  "worker_threads",
  "zlib",
]);

function packageName(specifier: string): string {
  const parts = specifier.split("/");
  return specifier.startsWith("@") ? parts.slice(0, 2).join("/") : (parts[0] ?? specifier);
}

export function importedModules(content: string): { specifiers: string[]; dynamic: string[] } {
  const specifiers: string[] = [];
  const dynamic: string[] = [];
  for (const match of content.matchAll(IMPORT_SPECIFIER)) {
    const groups = match.groups ?? {};
    const literal = groups.from ?? groups.bare;
    if (literal !== undefined) specifiers.push(literal);
    const call = groups.dynamic ?? groups.required;
    if (call !== undefined) {
      const quoted = /^\s*(['"])([^'"]+)\1\s*$/.exec(call);
      if (quoted?.[2] !== undefined && groups.dynamic !== undefined) specifiers.push(quoted[2]);
      else dynamic.push(call.trim().slice(0, 60));
    }
  }
  return { specifiers, dynamic };
}

export interface SourcePolicy {
  builtins: ReadonlySet<string>;
  processMembers: ReadonlySet<string>;
  env: "none" | "listed" | "any";
  serverPath: (path: string) => boolean;
}

const NOTHING: ReadonlySet<string> = new Set();

const BROWSER_POLICY: SourcePolicy = {
  builtins: NOTHING,
  processMembers: NOTHING,
  env: "none",
  serverPath: () => false,
};

const NEXT_POLICY: SourcePolicy = {
  builtins: NOTHING,
  processMembers: NOTHING,
  env: "listed",
  serverPath: (path) => /(?:^|\/)route\.ts$/.test(path) || path.startsWith("lib/"),
};

export const SOURCE_POLICIES: Readonly<Record<CodeTemplateId, SourcePolicy>> = {
  "vite-react": BROWSER_POLICY,
  "browser-extension": BROWSER_POLICY,
  "next-app": NEXT_POLICY,
  "next-fullstack": NEXT_POLICY,
  "node-api": {
    builtins: NOTHING,
    processMembers: NOTHING,
    env: "listed",
    serverPath: () => true,
  },
  "node-cli": {
    builtins: new Set(["fs", "fs/promises", "path", "readline", "readline/promises"]),
    processMembers: new Set(["argv", "stdin", "stdout", "stderr", "exitCode", "cwd", "platform"]),
    env: "any",
    serverPath: () => true,
  },
};

export interface SourceContext {
  envNames?: readonly string[];
}

function builtinName(specifier: string): string | null {
  const bare = specifier.startsWith("node:") ? specifier.slice(5) : specifier;
  return specifier.startsWith("node:") || BUILTIN_MODULES.has(packageName(bare)) ? bare : null;
}

export function processIssues(
  policy: SourcePolicy,
  path: string,
  content: string,
  context: SourceContext = {},
): string[] {
  const issues = new Set<string>();
  const listed = new Set((context.envNames ?? []).filter((name) => ENV_NAME.test(name)));
  const server = policy.serverPath(path) && !USE_CLIENT.test(content);
  for (const match of content.matchAll(PROCESS_ACCESS)) {
    const member = match.groups?.member;
    if (match.groups?.computed !== undefined || member === undefined) {
      issues.add(PROCESS_ISSUE);
      continue;
    }
    if (member !== "env") {
      if (!policy.processMembers.has(member)) issues.add(PROCESS_ISSUE);
      continue;
    }
    const name = ENV_ACCESS.exec(content.slice(match.index + match[0].length))?.groups?.name;
    if (policy.env === "none" || name === undefined) {
      issues.add(PROCESS_ISSUE);
      continue;
    }
    if (policy.env === "any") continue;
    if (!listed.has(name)) {
      issues.add(`reads ${name}, which is not a connected integration of this project`);
      continue;
    }
    if (!server && !name.startsWith("NEXT_PUBLIC_"))
      issues.add(`reads ${name} outside a server-only file (a route handler or a lib/ module)`);
  }
  return [...issues];
}

export function checkCodeSource(
  manifest: Pick<CodeTemplateManifest, "id" | "writableRoots" | "dependencies" | "devDependencies">,
  path: string,
  content: string,
  limits: Pick<CodeLimits, "fileBytes"> = CODE_LIMITS,
  context: SourceContext = {},
): string[] {
  const policy = SOURCE_POLICIES[manifest.id];
  const issues: string[] = [];
  if (!isWritableCodePath(manifest, path))
    issues.push(`${path} is not a writable source path of this template`);
  if (Buffer.byteLength(content, "utf8") > limits.fileBytes)
    issues.push(`${path} is larger than ${String(limits.fileBytes)} bytes`);
  if (!/\.(?:ts|tsx)$/.test(path)) return issues;
  const allowed = new Set([
    ...Object.keys(manifest.dependencies),
    ...Object.keys(manifest.devDependencies),
  ]);
  const { specifiers, dynamic } = importedModules(content);
  for (const specifier of specifiers) {
    if (specifier.startsWith("./") || specifier.startsWith("../")) continue;
    const builtin = builtinName(specifier);
    if (builtin !== null) {
      if (!policy.builtins.has(builtin)) issues.push(`imports the Node.js module ${specifier}`);
    } else if (!allowed.has(packageName(specifier)))
      issues.push(`imports ${specifier}, which is not a dependency of this template`);
  }
  for (const call of dynamic) issues.push(`loads a module by a computed name (${call})`);
  issues.push(...processIssues(policy, path, content, context));
  for (const rule of FORBIDDEN_SOURCE) if (rule.pattern.test(content)) issues.push(rule.issue);
  for (const { id, pattern } of SECRET_LITERAL_PATTERNS)
    if (pattern.test(content)) issues.push(`contains what looks like a ${id}`);
  return issues;
}

const BUILD_MEDIA: Readonly<Record<string, string>> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".txt": "text/plain; charset=utf-8",
};

export function buildMediaType(path: string): string | null {
  const extension = /\.[a-z0-9]+$/.exec(path)?.[0];
  return extension === undefined ? null : (BUILD_MEDIA[extension] ?? null);
}

const MODULE_SYNTAX = /\bimport\.meta\b|^\s*(?:import|export)\s*[{*\w"']/m;

const SCRIPT_TAG = /<script\b(?<attributes>[^>]*)>(?<body>[\s\S]*?)<\/script\s*>/gi;
const LINK_TAG = /<link\b(?<attributes>[^>]*)>/gi;
const ATTRIBUTE = (name: string) => new RegExp(`\\b${name}\\s*=\\s*(["'])(?<value>[^"']*)\\1`, "i");
const ASSET_REFERENCE = /^\.\/assets\/[a-z0-9][a-z0-9._-]*$/;

function attribute(attributes: string, name: string): string | null {
  return ATTRIBUTE(name).exec(attributes)?.groups?.value ?? null;
}

export function checkIndexHtml(html: string, assets: ReadonlySet<string>): string[] {
  const issues: string[] = [];
  let scripts = 0;
  for (const match of html.matchAll(SCRIPT_TAG)) {
    scripts += 1;
    const attributes = match.groups?.attributes ?? "";
    const body = match.groups?.body ?? "";
    const src = attribute(attributes, "src");
    if (body.trim() !== "") issues.push("index.html has an inline script");
    if (src === null) {
      if (body.trim() === "") issues.push("index.html has a script without a source");
      continue;
    }
    const type = attribute(attributes, "type");
    if (type !== null && type !== "text/javascript") issues.push(`a script has type="${type}"`);
    if (/\bcrossorigin\b/i.test(attributes)) issues.push("a script asks for CORS (crossorigin)");
    if (!ASSET_REFERENCE.test(src) || !assets.has(src.slice(2)))
      issues.push(`a script loads ${src.slice(0, 80)}, not a built file under assets/`);
  }
  if (scripts === 0) issues.push("index.html loads no script");
  for (const match of html.matchAll(LINK_TAG)) {
    const attributes = match.groups?.attributes ?? "";
    const rel = (attribute(attributes, "rel") ?? "").toLowerCase();
    const href = attribute(attributes, "href") ?? "";
    if (rel === "modulepreload" || rel === "preload" || rel === "prefetch")
      issues.push(`index.html preloads ${href.slice(0, 80)}`);
    else if (rel === "stylesheet" && (!ASSET_REFERENCE.test(href) || !assets.has(href.slice(2))))
      issues.push(`a stylesheet loads ${href.slice(0, 80)}, not a built file under assets/`);
    else if (rel !== "stylesheet" && rel !== "icon") issues.push(`index.html links rel="${rel}"`);
  }
  if (/\bon[a-z]+\s*=/i.test(html.replace(SCRIPT_TAG, "")))
    issues.push("index.html has an inline event handler");
  if (/\bstyle\s*=/i.test(html)) issues.push("index.html has an inline style attribute");
  if (/<style\b/i.test(html)) issues.push("index.html has an inline style element");
  if (/<base\b/i.test(html)) issues.push("index.html sets a base URL");
  return issues;
}

export function checkStaticBuild(files: readonly BuildFile[]): string[] {
  const issues: string[] = [];
  if (files.length === 0) return ["The build produced no files"];
  if (files.length > CODE_LIMITS.staticBuildFiles)
    issues.push(`The build has more than ${String(CODE_LIMITS.staticBuildFiles)} files`);
  const bytes = files.reduce((sum, file) => sum + file.bytes.byteLength, 0);
  if (bytes > CODE_LIMITS.staticBuildBytes)
    issues.push(`The build is larger than ${String(CODE_LIMITS.staticBuildBytes)} bytes`);
  const assets = new Set<string>();
  for (const file of files) {
    if (!FILE_PATH_PATTERN.test(file.path))
      issues.push(`${file.path.slice(0, 80)} is not a safe file name`);
    else if (file.path !== "index.html" && !file.path.startsWith(ASSETS_DIRECTORY))
      issues.push(`${file.path} is outside assets/`);
    if (buildMediaType(file.path) === null)
      issues.push(`${file.path} has a media type that is not served`);
    if (file.path.startsWith(ASSETS_DIRECTORY)) assets.add(file.path);
    if (file.path.endsWith(".js") && MODULE_SYNTAX.test(Buffer.from(file.bytes).toString("utf8")))
      issues.push(`${file.path} is a module script, not a classic one`);
  }
  const index = files.find((file) => file.path === "index.html");
  if (index === undefined) issues.push("The build has no index.html");
  else issues.push(...checkIndexHtml(Buffer.from(index.bytes).toString("utf8"), assets));
  return issues;
}

export const EXTENSION_MANIFEST_FILE = "manifest.json";
const HOST_PERMISSION_KEYS = ["host_permissions", "optional_host_permissions"];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function checkExtensionManifest(text: string): string[] {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return ["manifest.json is not valid JSON"];
  }
  if (!isRecord(raw)) return ["manifest.json is not a JSON object"];
  const issues: string[] = [];
  for (const key of HOST_PERMISSION_KEYS)
    if (key in raw) {
      const value = raw[key];
      const listed = Array.isArray(value) ? value.map(String).join(", ") : String(value);
      issues.push(`manifest.json asks for host permissions (${listed.slice(0, 80)})`);
    }
  const permissions = raw.permissions;
  if (Array.isArray(permissions))
    for (const permission of permissions)
      if (!(EXTENSION_PERMISSIONS as readonly unknown[]).includes(permission))
        issues.push(`manifest.json asks for the ${String(permission).slice(0, 40)} permission`);
  const parsed = ExtensionManifestSchema.safeParse(raw);
  if (!parsed.success)
    for (const issue of parsed.error.issues) {
      if (issue.code === "unrecognized_keys") {
        for (const key of issue.keys)
          if (!HOST_PERMISSION_KEYS.includes(key))
            issues.push(
              `manifest.json sets ${[...issue.path, key].join(".").slice(0, 60)}, which this template does not allow`,
            );
        continue;
      }
      if (issue.path[0] === "permissions" && Array.isArray(permissions)) continue;
      issues.push(
        `manifest.json ${issue.path.join(".") || "root"}: ${issue.message}`.slice(0, 200),
      );
    }
  return [...new Set(issues)];
}

function referencedPaths(manifest: Record<string, unknown>): string[] {
  const paths: string[] = [];
  const add = (value: unknown) => {
    if (typeof value === "string") paths.push(value);
    else if (isRecord(value)) for (const inner of Object.values(value)) add(inner);
  };
  const action = manifest.action;
  if (isRecord(action)) {
    add(action.default_popup);
    add(action.default_icon);
  }
  const background = manifest.background;
  if (isRecord(background)) add(background.service_worker);
  add(manifest.icons);
  add(manifest.options_page);
  return paths;
}

export function checkExtensionBuild(files: readonly BuildFile[]): string[] {
  const manifest = files.find((file) => file.path === EXTENSION_MANIFEST_FILE);
  if (manifest === undefined) return ["The build has no manifest.json"];
  const text = Buffer.from(manifest.bytes).toString("utf8");
  const issues = checkExtensionManifest(text);
  if (issues.length > 0) return issues;
  const present = new Set(files.map((file) => file.path));
  for (const path of referencedPaths(JSON.parse(text) as Record<string, unknown>))
    if (!present.has(path))
      issues.push(`manifest.json names ${path}, which the build does not contain`);
  for (const file of files)
    if (!FILE_PATH_PATTERN.test(file.path.toLowerCase()))
      issues.push(`${file.path.slice(0, 80)} is not a safe file name`);
  return issues;
}
