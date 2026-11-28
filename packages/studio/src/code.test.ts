import { describe, expect, test } from "vitest";

import {
  CODE_BUDGETS,
  CODE_DEPENDENCY_ALLOWLIST,
  CODE_FRAMEWORKS,
  CODE_LIMITS,
  CODE_LIMITS_BYOK,
  CODE_PROTECTED_FILES,
  CODE_TEMPLATE_IDS,
  CodeFileSchema,
  CodeFileSchemaFor,
  CodeTemplateIdSchema,
  CodeTemplateManifestSchema,
  CodeVersionSchema,
  codeBudgetsFor,
  isWritableCodePath,
} from "./code";
import { SmokePlanSchema } from "./fullstack";

describe("code template ids", () => {
  test("list the full-stack, API, CLI and browser extension templates", () => {
    expect(CODE_TEMPLATE_IDS).toEqual([
      "vite-react",
      "next-app",
      "next-fullstack",
      "node-api",
      "node-cli",
      "browser-extension",
    ]);
    expect(CodeTemplateIdSchema.safeParse("browser-extension").success).toBe(true);
    expect(CodeTemplateIdSchema.safeParse("python-flask").success).toBe(false);
  });
});

const sha = "a".repeat(64);

function manifest(overrides: Record<string, unknown>) {
  return {
    id: "node-api",
    version: "1.0.0",
    framework: "node",
    stack: [],
    dependencies: { hono: "4.9.1", "@hono/node-server": "1.19.1" },
    devDependencies: { typescript: "6.0.3", vitest: "5.1.1" },
    lockfileSha256: sha,
    writableRoots: ["src/"],
    commands: {
      typecheck: { cmd: "npm", args: ["run", "typecheck"], timeoutMs: 60_000 },
      build: { cmd: "npm", args: ["run", "build"], timeoutMs: 60_000 },
      test: { cmd: "npm", args: ["test"], timeoutMs: 60_000 },
    },
    output: {
      kind: "server",
      port: 3000,
      start: { cmd: "npm", args: ["run", "start"], timeoutMs: 600_000 },
    },
    env: { vars: [] },
    smoke: null,
    ...overrides,
  };
}

describe("code budgets per audience", () => {
  test("the visitor's own model gets the larger budgets and limits", () => {
    expect(codeBudgetsFor("byok").budgets.create).toEqual({
      modelCalls: 120,
      tokens: 1_500_000,
    });
    expect(codeBudgetsFor("byok").budgets.change).toEqual({ modelCalls: 48, tokens: 600_000 });
    expect(codeBudgetsFor("byok").limits).toMatchObject({
      files: 80,
      fileBytes: 49_152,
      sourceBytes: 1_048_576,
    });
    expect(CODE_LIMITS_BYOK.briefChars).toBe(CODE_LIMITS.briefChars);
  });

  test("the free chain keeps today's budgets and limits", () => {
    expect(codeBudgetsFor("public-demo")).toEqual({ budgets: CODE_BUDGETS, limits: CODE_LIMITS });
    expect(codeBudgetsFor("owner")).toEqual({ budgets: CODE_BUDGETS, limits: CODE_LIMITS });
  });

  test("CodeFileSchema accepts a 49,152-byte file only through the BYOK limits", () => {
    const content = "x".repeat(49_152);
    const file = { path: "src/big.ts", content, sha256: sha, bytes: 49_152 };
    expect(CodeFileSchema.safeParse(file).success).toBe(false);
    expect(CodeFileSchemaFor(CODE_LIMITS).safeParse(file).success).toBe(false);
    expect(CodeFileSchemaFor(CODE_LIMITS_BYOK).safeParse(file).success).toBe(true);
    expect(
      CodeFileSchemaFor(CODE_LIMITS_BYOK).safeParse({
        ...file,
        content: `${content}x`,
        bytes: 49_153,
      }).success,
    ).toBe(false);
  });

  test("records written by a run on the visitor's own model parse", () => {
    const entries = Array.from({ length: 80 }, (_, index) => ({
      path: `src/file-${String(index)}.ts`,
      sha256: sha,
      bytes: 49_152,
      source: "model",
    }));
    const version = {
      id: "00000000-0000-4000-8000-000000000001",
      projectId: "00000000-0000-4000-8000-000000000002",
      number: 1,
      parentVersionId: "00000000-0000-4000-8000-000000000003",
      templateId: "next-app",
      templateVersion: "1.0.0",
      sourceHash: sha,
      files: entries,
      status: "verified",
      buildHash: null,
      runId: "00000000-0000-4000-8000-000000000004",
      createdAt: "2026-11-28T00:00:00.000Z",
    };
    expect(CodeVersionSchema.safeParse(version).success).toBe(true);
    expect(
      CodeVersionSchema.safeParse({
        ...version,
        files: [...entries, { ...entries[0], path: "src/one-too-many.ts" }],
      }).success,
    ).toBe(false);
  });
});

describe("template manifests for the new kinds", () => {
  test("frameworks include node and extension", () => {
    expect(CODE_FRAMEWORKS).toEqual(["vite-react", "next", "node", "extension"]);
  });

  test("a node template is a server or a package", () => {
    expect(CodeTemplateManifestSchema.safeParse(manifest({})).success).toBe(true);
    expect(
      CodeTemplateManifestSchema.safeParse(
        manifest({
          id: "node-cli",
          dependencies: { commander: "14.0.0" },
          output: { kind: "package", dir: "dist/" },
        }),
      ).success,
    ).toBe(true);
    expect(
      CodeTemplateManifestSchema.safeParse(manifest({ output: { kind: "static", dir: "dist/" } }))
        .success,
    ).toBe(false);
  });

  test("an extension template builds an unpacked extension folder and nothing else", () => {
    const extension = {
      id: "browser-extension",
      framework: "extension",
      dependencies: {},
      devDependencies: { "@types/chrome": "0.1.4", "@crxjs/vite-plugin": "2.2.0", vite: "8.3.8" },
    };
    expect(
      CodeTemplateManifestSchema.safeParse(
        manifest({ ...extension, output: { kind: "extension", dir: "dist/" } }),
      ).success,
    ).toBe(true);
    expect(CodeTemplateManifestSchema.safeParse(manifest(extension)).success).toBe(false);
    expect(
      CodeTemplateManifestSchema.safeParse(
        manifest({ framework: "next", output: { kind: "extension", dir: "dist/" } }),
      ).success,
    ).toBe(false);
  });

  test("the allow-list carries the new template dependencies and manifest.json is protected", () => {
    for (const name of [
      "hono",
      "@hono/node-server",
      "commander",
      "@types/chrome",
      "@crxjs/vite-plugin",
    ])
      expect(CODE_DEPENDENCY_ALLOWLIST).toContain(name);
    expect(CODE_PROTECTED_FILES).toContain("manifest.json");
    expect(isWritableCodePath({ writableRoots: ["src/"] }, "manifest.json")).toBe(false);
  });

  test("a smoke plan may run the built CLI with node", () => {
    expect(
      SmokePlanSchema.safeParse({
        steps: [{ kind: "exec", args: ["dist/cli.js", "--help"], expectExit: 0 }],
      }).success,
    ).toBe(true);
    expect(
      SmokePlanSchema.safeParse({
        steps: [{ kind: "exec", args: ["-e", "process.exit(0)"], expectExit: 0 }],
      }).success,
    ).toBe(false);
  });
});
