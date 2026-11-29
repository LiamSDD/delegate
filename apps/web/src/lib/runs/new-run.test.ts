import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { GOAL_PAGE_PATH, NEW_RUN_HREF } from "./new-run";

const SRC = path.join(import.meta.dirname, "..", "..");

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(full);
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [full] : [];
  });
}

describe("NEW_RUN_HREF", () => {
  it("opens the goal page, which always renders the mission box", () => {
    expect(NEW_RUN_HREF).toBe("/studio?focus=mission");
    const page = readFileSync(path.join(SRC, "app", "studio", "page.tsx"), "utf8");
    expect(GOAL_PAGE_PATH).toBe("/studio");
    expect(page).toContain("<GoalHome />");
  });

  it("is the only way the app links to the mission box", () => {
    const offenders = sourceFiles(SRC).filter((file) =>
      readFileSync(file, "utf8").includes('"/?focus=mission"'),
    );
    expect(offenders.map((file) => path.relative(SRC, file))).toEqual([]);
  });
});
