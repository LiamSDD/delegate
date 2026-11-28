import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Script } from "node:vm";

import ts from "typescript";
import { describe, expect, it } from "vitest";

import { KIT_JS } from "./kit-js.generated";

const SOURCES = [
  "runtime/copy.ts",
  "render/numbers.ts",
  "expr/expression.ts",
  "app/core.ts",
  "runtime/embed-resize.ts",
  "runtime/browser.ts",
];
const GENERATED = fileURLToPath(new URL("./kit-js.generated.ts", import.meta.url));

function source(path: string): string {
  return readFileSync(fileURLToPath(new URL(`../${path}`, import.meta.url)), "utf8");
}

function transpile(path: string): string {
  const output = ts.transpileModule(source(path), {
    fileName: path,
    compilerOptions: {
      target: ts.ScriptTarget.ES2020,
      module: ts.ModuleKind.ESNext,
      removeComments: true,
      isolatedModules: true,
      verbatimModuleSyntax: false,
      newLine: ts.NewLineKind.LineFeed,
    },
  }).outputText;
  return output
    .replace(/^\/\/\/.*\n/gm, "")
    .replace(/^import[^;]*;\n/gm, "")
    .replace(/^export \{\};\n/gm, "")
    .replace(/^export (?=(?:async )?function|const|class|let)/gm, "")
    .trim();
}

function lines(): string[] {
  return SOURCES.map(transpile).join("\n").split("\n");
}

export function buildKitRuntime(): string {
  const body = lines()
    .map((line) => line.trimStart())
    .filter((line) => line !== "")
    .join("\n");
  return `(function () {\n"use strict";\n${body}\nboot();\n})();\n`;
}

describe("the kit runtime script", () => {
  const built = buildKitRuntime();

  it("is generated from the runtime sources and committed unchanged", () => {
    if (process.env.UPDATE_KIT_RUNTIME === "1") {
      writeFileSync(GENERATED, `export const KIT_JS = ${JSON.stringify(built)};\n`);
      return;
    }
    expect(KIT_JS, "run UPDATE_KIT_RUNTIME=1 vitest run src/runtime/build-runtime.test.ts").toBe(
      built,
    );
  });

  it("is a classic script with no module syntax, no eval and no HTML injection", () => {
    expect(built).not.toMatch(/^\s*(?:import|export)\s/m);
    for (const forbidden of [
      "innerHTML",
      "outerHTML",
      "insertAdjacentHTML",
      "document.write",
      "eval(",
      "new Function",
      'setTimeout("',
      "importScripts",
      "<script",
    ])
      expect(built, forbidden).not.toContain(forbidden);
  });

  it("has no template literal across lines, so trimming indentation never changes a string", () => {
    expect(lines().filter((line) => (line.match(/`/g) ?? []).length % 2 === 1)).toEqual([]);
  });

  it("parses as a script and stays small", () => {
    expect(() => new Script(built)).not.toThrow();
    expect(new TextEncoder().encode(built).byteLength).toBeLessThan(60 * 1024);
  });

  it("only imports types or other runtime sources, so concatenation keeps its meaning", () => {
    for (const path of SOURCES) {
      const imports = [...source(path).matchAll(/^import\s+([\s\S]*?)\s+from\s+"([^"]+)";/gm)];
      for (const [, names = "", from = ""] of imports) {
        if (from.startsWith(".")) continue;
        expect(
          names.trim().startsWith("type ") || /^\{\s*type\s/.test(names.trim()),
          `${path} imports ${from}`,
        ).toBe(true);
      }
    }
  });
});
