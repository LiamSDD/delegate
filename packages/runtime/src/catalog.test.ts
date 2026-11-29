import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import * as catalog from "./catalog";
import * as runtime from "./index";

const SRC = import.meta.dirname;

function valueImports(file: string): string[] {
  const source = readFileSync(file, "utf8");
  const found: string[] = [];
  const statement = /^(?:import|export)\s+(?!type\b)[^;]*?\bfrom\s+"([^"]+)";/gm;
  for (const match of source.matchAll(statement)) if (match[1] !== undefined) found.push(match[1]);
  return found;
}

function reachable(entry: string): { files: Set<string>; packages: Set<string> } {
  const files = new Set<string>();
  const packages = new Set<string>();
  const queue = [entry];
  while (queue.length > 0) {
    const file = queue.pop();
    if (file === undefined || files.has(file)) continue;
    files.add(file);
    for (const specifier of valueImports(file)) {
      if (!specifier.startsWith(".")) {
        packages.add(specifier);
        continue;
      }
      if (specifier.endsWith(".json")) continue;
      queue.push(`${path.resolve(path.dirname(file), specifier)}.ts`);
    }
  }
  return { files, packages };
}

describe("@delegate/runtime/catalog", () => {
  it("stays small enough for the browser: no events, missions, router or Studio code", () => {
    const { files, packages } = reachable(path.join(SRC, "catalog.ts"));
    expect([...packages].sort()).toEqual(["zod"]);
    const relative = [...files].map((file) => path.relative(SRC, file)).sort();
    expect(relative).toEqual([
      "catalog.ts",
      "credentials/input.ts",
      "model-roles.ts",
      "pricing.ts",
      "providers/catalog.ts",
      "providers/types.ts",
    ]);
  });

  it("exports the same values as the main entry for everything it offers", () => {
    const main = runtime as Record<string, unknown>;
    for (const [name, value] of Object.entries(catalog)) expect(main[name], name).toBe(value);
  });
});
