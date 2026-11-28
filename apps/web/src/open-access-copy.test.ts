import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

const ROOT = fileURLToPath(new URL("../../..", import.meta.url));

const SOURCES = [
  "apps/web/src",
  "apps/public-sites/src",
  "packages/studio/src",
  "packages/policy/src",
  "packages/sdk/src",
  "packages/cli/src",
  "packages/runtime/src/agent",
  "packages/runtime/src/missions/autopilot",
  "packages/runtime/src/missions/ship-a-pr",
  "packages/runtime/src/missions/studio-public",
  "packages/runtime/src/missions/studio-code",
  "packages/runtime/src/missions/studio-ship",
];

const TIER_WORDS = /\b(?:guests?|demo)\b/i;
const OLD_RETENTION = /\b(?:7|seven)[ -]days?\b/i;

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      if (["testing", "fixtures", "node_modules", "e2e"].includes(name)) continue;
      out.push(...sourceFiles(path));
    } else if (/\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) && !name.includes("fixture"))
      out.push(path);
  }
  return out;
}

function sentences(text: string): string[] {
  const literals = text.match(/"(?:[^"\\\n]|\\.)*"|`(?:[^`\\]|\\.)*`|>[^<>{}=;&|]+</g) ?? [];
  return literals
    .map((literal) => literal.replace(/\$\{[^}]*\}/g, ""))
    .filter((literal) => /[A-Za-z]+ [A-Za-z]+/.test(literal));
}

function offenders(pattern: RegExp): string[] {
  const found: string[] = [];
  for (const dir of SOURCES)
    for (const file of sourceFiles(join(ROOT, dir))) {
      for (const sentence of sentences(readFileSync(file, "utf8")))
        if (pattern.test(sentence))
          found.push(`${relative(ROOT, file)}: ${sentence.slice(0, 120)}`);
    }
  return found;
}

describe("open access copy", () => {
  it("never shows a visitor a guest or demo tier", () => {
    expect(offenders(TIER_WORDS)).toEqual([]);
  });

  it("never promises the old 7-day retention", () => {
    expect(offenders(OLD_RETENTION)).toEqual([]);
  });
});
