import { existsSync, readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

const root = fileURLToPath(new URL("..", import.meta.url));
const plan = JSON.parse(readFileSync(`${root}docs/plans/m6-workstreams.json`, "utf8"));

const FOUNDATION_REGISTRIES = [
  "packages/runtime/src/server.ts",
  "packages/runtime/src/events.ts",
  "packages/runtime/src/mission-registry.ts",
  "packages/runtime/src/missions/index.ts",
  "packages/policy/src/defaults.ts",
  "packages/db/migrations/0010_studio.sql",
  "packages/db/src/schema/studio.ts",
  "packages/evals/src/redteam/targets/index.ts",
  "packages/evals/src/redteam/schema.ts",
  "packages/evals/src/redteam/runner.ts",
  "packages/evals/src/redteam/report.ts",
  "packages/mcp-server/src/server.ts",
  "apps/web/src/flags.ts",
  "apps/web/src/server/api.ts",
  "apps/web/src/server/deps.ts",
  "apps/web/src/server/mcp-endpoint.ts",
  "apps/web/src/server/studio/deps.ts",
  "apps/web/src/server/studio/http.ts",
  "apps/web/src/server/studio/start-run.ts",
  "apps/web/src/components/run/run-view.tsx",
  "apps/web/src/components/run/panels/registry.ts",
  "apps/web/src/components/site-header.tsx",
  "apps/web/src/lib/nav.ts",
];

function prefixOf(pattern) {
  const star = pattern.indexOf("*");
  return star === -1 ? null : pattern.slice(0, star);
}

function covers(pattern, other) {
  if (pattern === other) return true;
  const prefix = prefixOf(pattern);
  return prefix !== null && other.startsWith(prefix);
}

const strings = (value) =>
  Array.isArray(value) && value.every((item) => typeof item === "string" && item.trim() !== "");

function sourceFiles(directory) {
  return readdirSync(`${root}${directory}`, { withFileTypes: true }).flatMap((entry) => {
    const path = `${directory}/${entry.name}`;
    if (entry.isDirectory()) return entry.name === "node_modules" ? [] : sourceFiles(path);
    return /\.(ts|tsx)$/.test(entry.name) ? [path] : [];
  });
}

describe("studio fakes", () => {
  it("are imported only by tests and the red-team harness, never by a product path", () => {
    const product = [
      "apps/web/src",
      "packages/runtime/src",
      "packages/db/src",
      "packages/policy/src",
      "packages/mcp-server/src",
      "packages/studio-kit/src",
      "packages/studio-checks/src",
    ]
      .flatMap(sourceFiles)
      .filter((file) => !/\.test\.tsx?$/.test(file) && !file.includes("/testing/"));
    const offenders = product.filter((file) =>
      readFileSync(`${root}${file}`, "utf8").includes("@delegate/studio/testing"),
    );
    expect(product.length).toBeGreaterThan(300);
    expect(offenders).toEqual([]);
  });
});

describe("docs/plans/m6-workstreams.json", () => {
  const { workstreams } = plan;

  it("has the agreed shape", () => {
    expect(plan.milestone).toBe("M6");
    expect(strings(plan.doneWhen) && plan.doneWhen.length > 0).toBe(true);
    expect(workstreams.length).toBeGreaterThanOrEqual(6);
    expect(workstreams.length).toBeLessThanOrEqual(10);
    for (const stream of workstreams) {
      expect(stream.key, stream.key).toMatch(/^[a-z][a-z0-9]*(-[a-z0-9]+)*$/);
      for (const field of ["title", "goal"]) expect(typeof stream[field], field).toBe("string");
      for (const field of [
        "ownedPaths",
        "implements",
        "consumes",
        "tasks",
        "acceptance",
        "outOfScope",
        "risks",
      ])
        expect(strings(stream[field]) && stream[field].length > 0, `${stream.key}.${field}`).toBe(
          true,
        );
      for (const shared of stream.sharedFiles) {
        expect(typeof shared.path).toBe("string");
        expect(shared.allowedEdit.length, shared.path).toBeGreaterThan(20);
      }
      for (const field of ["migration", "adr"])
        expect(stream[field] === null || typeof stream[field] === "string", field).toBe(true);
    }
    expect(new Set(workstreams.map((stream) => stream.key)).size).toBe(workstreams.length);
    for (const step of plan.postIntegration) {
      expect(step.key).toMatch(/^[a-z][a-z0-9-]*$/);
      expect(strings(step.tasks) && step.tasks.length > 0, step.key).toBe(true);
    }
  });

  it("gives every workstream paths no other workstream owns", () => {
    const owned = workstreams.flatMap((stream) =>
      stream.ownedPaths.map((path) => ({ key: stream.key, path })),
    );
    const clashes = [];
    for (const a of owned)
      for (const b of owned)
        if (a.key < b.key && (covers(a.path, b.path) || covers(b.path, a.path)))
          clashes.push(`${a.key}:${a.path} overlaps ${b.key}:${b.path}`);
    expect(clashes).toEqual([]);
  });

  it("lets at most one workstream edit each shared file, and none edit another's owned path", () => {
    const shared = workstreams.flatMap((stream) =>
      stream.sharedFiles.map((file) => ({ key: stream.key, path: file.path })),
    );
    expect(new Set(shared.map((file) => file.path)).size).toBe(shared.length);
    for (const file of shared) {
      expect(existsSync(`${root}${file.path}`), `${file.path} exists`).toBe(true);
      for (const stream of workstreams)
        for (const pattern of stream.ownedPaths)
          expect(covers(pattern, file.path), `${file.path} is owned by ${stream.key}`).toBe(false);
    }
  });

  it("keeps the foundation's registries out of every workstream's hands", () => {
    for (const path of FOUNDATION_REGISTRIES) {
      expect(existsSync(`${root}${path}`), `${path} exists`).toBe(true);
      for (const stream of workstreams) {
        expect(
          stream.sharedFiles.map((file) => file.path),
          stream.key,
        ).not.toContain(path);
        for (const pattern of stream.ownedPaths)
          expect(covers(pattern, path), `${path} owned by ${stream.key}`).toBe(false);
      }
    }
  });

  it("reserves migration numbers from 0014 and ADR numbers from 0022", () => {
    const numbers = (field, floor) =>
      workstreams
        .map((stream) => stream[field])
        .filter((value) => value !== null)
        .map((value) => Number(/^(\d{4})/.exec(value)?.[1]))
        .every((number) => Number.isInteger(number) && number >= floor);
    expect(numbers("migration", 14)).toBe(true);
    expect(numbers("adr", 22)).toBe(true);
    const migrations = workstreams.map((stream) => stream.migration).filter((v) => v !== null);
    expect(new Set(migrations.map((value) => value.slice(0, 4))).size).toBe(migrations.length);
  });

  it("points at stub files that already exist, so a workstream replaces rather than creates them", () => {
    const stubs = [
      "packages/studio-kit/src/index.ts",
      "packages/studio-checks/src/index.ts",
      "packages/runtime/src/missions/studio/run.ts",
      "packages/runtime/src/missions/studio-ship/run.ts",
      "packages/runtime/src/missions/studio-assistant/prompt-files.ts",
      "apps/web/src/server/studio/store.ts",
      "apps/web/src/server/studio/projects-api.ts",
      "apps/web/src/server/studio/preview-api.ts",
      "apps/web/src/server/studio/ship-api.ts",
      "apps/web/src/server/studio/ai-api.ts",
      "apps/web/src/server/studio/continuation-api.ts",
      "apps/web/src/server/studio/mcp-backend.ts",
      "apps/web/src/components/studio-preview/preview-frame.tsx",
      "apps/web/src/components/studio-ai/ai-panel.tsx",
      "apps/web/src/components/studio-ship/ship-panel.tsx",
      "packages/evals/src/redteam/targets/studio-compile.ts",
      "packages/evals/src/redteam/targets/studio-build.ts",
      "packages/evals/src/redteam/targets/studio-preview.ts",
      "packages/evals/src/redteam/targets/studio-publish.ts",
      "packages/evals/src/redteam/targets/studio-ship.ts",
      "packages/evals/src/redteam/targets/studio-gateway.ts",
    ];
    for (const stub of stubs) {
      expect(existsSync(`${root}${stub}`), `${stub} exists`).toBe(true);
      const owners = workstreams.filter((stream) =>
        stream.ownedPaths.some((pattern) => covers(pattern, stub)),
      );
      expect(
        owners.map((stream) => stream.key),
        stub,
      ).toHaveLength(1);
    }
  });
});
