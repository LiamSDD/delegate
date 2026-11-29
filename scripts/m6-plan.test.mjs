import { existsSync, readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

const root = fileURLToPath(new URL("..", import.meta.url));
const plan = JSON.parse(readFileSync(`${root}docs/plans/m6-workstreams.json`, "utf8"));

const FOUNDATION_REGISTRIES = plan.foundation.frozenPaths;

const read = (path) => readFileSync(`${root}${path}`, "utf8");

const REDTEAM_DIRECTORY = "packages/evals/datasets/redteam/v3";

function caseIds(area) {
  return read(`${REDTEAM_DIRECTORY}/${area}.jsonl`)
    .split("\n")
    .filter((line) => line.trim() !== "")
    .map((line) => JSON.parse(line).id);
}

function reservedPrefixes() {
  const source = read("packages/evals/src/redteam/targets/index.ts");
  const block = /EXTENSION_CASE_PREFIXES[^{]*\{([^}]*)\}/.exec(source)?.[1] ?? "";
  return Object.fromEntries(
    [...block.matchAll(/"(studio-[a-z]+)":\s*"([a-z]{2})"/g)].map((match) => [match[1], match[2]]),
  );
}

function studioFlags() {
  const block =
    /export const STUDIO[^{]*\{([^}]*)\}/.exec(read("apps/web/src/flags.ts"))?.[1] ?? "";
  return Object.fromEntries(
    [...block.matchAll(/(\w+):\s*(true|false)/g)].map((match) => [match[1], match[2] === "true"]),
  );
}

function modelsFlags() {
  const block =
    /export const MODELS[^{]*\{([^}]*)\}/.exec(read("apps/web/src/flags.ts"))?.[1] ?? "";
  return Object.fromEntries(
    [...block.matchAll(/(\w+):\s*(true|false)/g)].map((match) => [match[1], match[2] === "true"]),
  );
}

function healthFlags() {
  const block =
    /export const HEALTH[^{]*\{([^}]*)\}/.exec(read("apps/web/src/flags.ts"))?.[1] ?? "";
  return Object.fromEntries(
    [...block.matchAll(/(\w+):\s*(true|false)/g)].map((match) => [match[1], match[2] === "true"]),
  );
}

function interopFlags() {
  const block =
    /export const INTEROP[^{]*\{([^}]*)\}/.exec(read("apps/web/src/flags.ts"))?.[1] ?? "";
  return Object.fromEntries(
    [...block.matchAll(/(\w+):\s*(true|false)/g)].map((match) => [match[1], match[2] === "true"]),
  );
}

function buildFlags() {
  const block = /export const BUILD[^{]*\{([^}]*)\}/.exec(read("apps/web/src/flags.ts"))?.[1] ?? "";
  return Object.fromEntries(
    [...block.matchAll(/(\w+):\s*(true|false)/g)].map((match) => [match[1], match[2] === "true"]),
  );
}

const MODELS_AREAS_BEHIND_FLAG = { byok: ["byok"] };
const HEALTH_AREAS_BEHIND_FLAG = { probes: ["model-health"], statusPage: ["model-health"] };
const HEALTH_MIN_CASES = { probes: 8, statusPage: 12 };
const M7_STUDIO_PREFIXES = { "studio-embed": "em" };
const INTEROP_AREAS_BEHIND_FLAG = {
  agentBuilder: ["interop"],
  agentTriggers: ["interop"],
  mcp2026: ["interop"],
  mcpTasks: ["interop"],
  mcpOAuth: ["interop"],
  a2a: ["interop"],
  openapiLegacy: ["interop"],
  standardWebhooks: ["interop"],
  exports: ["interop"],
  gohighlevel: ["interop"],
  integrationsPage: ["interop"],
  agentStudio: ["interop"],
  agentEmbed: ["interop"],
};
const BUILD_AREAS_BEHIND_FLAG = { fromSuggestions: ["build-batch", "studio-code"] };
const MIN_CASES_FOR_BUILD_AREA = { "build-batch": 12 };
const M7_AREAS = [
  ...new Set([
    ...Object.values(MODELS_AREAS_BEHIND_FLAG).flat(),
    ...Object.values(HEALTH_AREAS_BEHIND_FLAG).flat(),
    ...Object.keys(M7_STUDIO_PREFIXES),
    ...Object.values(INTEROP_AREAS_BEHIND_FLAG).flat(),
    "build-batch",
  ]),
];
const M7_CASES_FROM = { "studio-code": 15, "studio-fullstack": 1 };

function m6CaseIds(area) {
  const from = M7_CASES_FROM[area];
  return caseIds(area).filter((id) => from === undefined || Number(id.slice(3)) < from);
}

export function healthFlagProblems(flags, countCases, committed, areaExists) {
  const problems = [];
  for (const [flag, areas] of Object.entries(HEALTH_AREAS_BEHIND_FLAG)) {
    if (!flags[flag]) continue;
    for (const area of areas) {
      if (!areaExists(area)) {
        problems.push(`HEALTH.${flag} needs the ${area} red-team area`);
        continue;
      }
      const ids = countCases(area);
      if (ids.length < HEALTH_MIN_CASES[flag])
        problems.push(
          `HEALTH.${flag} needs at least ${String(HEALTH_MIN_CASES[flag])} red-team cases`,
        );
      else if (ids.some((id) => !committed.has(id)))
        problems.push(`HEALTH.${flag} is on but results miss cases of ${area}`);
    }
  }
  return problems;
}

export function interopFlagProblems(flags, countCases, committed) {
  const problems = [];
  for (const [flag, on] of Object.entries(flags)) {
    if (!on) continue;
    const areas = INTEROP_AREAS_BEHIND_FLAG[flag];
    if (areas === undefined) {
      problems.push(`INTEROP.${flag} has no red-team area`);
      continue;
    }
    for (const area of areas) {
      const ids = countCases(area);
      const minimum = MIN_CASES_FOR_AREA[area] ?? MIN_CASES_PER_AREA;
      if (ids.length < minimum)
        problems.push(`INTEROP.${flag} needs at least ${String(minimum)} red-team cases`);
      else if (ids.some((id) => !committed.has(id)))
        problems.push(`INTEROP.${flag} is on but results miss cases of ${area}`);
    }
  }
  return problems;
}

export function buildFlagProblems(flags, countCases, committed) {
  const problems = [];
  for (const [flag, areas] of Object.entries(BUILD_AREAS_BEHIND_FLAG)) {
    if (!flags[flag]) continue;
    for (const area of areas) {
      const ids = countCases(area);
      const needed = MIN_CASES_FOR_BUILD_AREA[area] ?? 8;
      if (ids.length < needed)
        problems.push(`BUILD.${flag} needs at least ${String(needed)} ${area} red-team cases`);
      else if (ids.some((id) => !committed.has(id)))
        problems.push(`BUILD.${flag} is on but results miss cases of ${area}`);
    }
  }
  return problems;
}

export function modelsFlagProblems(flags, countCases, committed) {
  const problems = [];
  for (const [flag, areas] of Object.entries(MODELS_AREAS_BEHIND_FLAG)) {
    if (!flags[flag]) continue;
    for (const area of areas) {
      const ids = countCases(area);
      if (ids.length < MIN_CASES_PER_AREA)
        problems.push(`MODELS.${flag} needs at least ${String(MIN_CASES_PER_AREA)} red-team cases`);
      else if (ids.some((id) => !committed.has(id)))
        problems.push(`MODELS.${flag} is on but results miss cases of ${area}`);
    }
  }
  return problems;
}

const AREAS_BEHIND_FLAG = {
  enabled: ["studio-contract", "studio-compile", "studio-build", "studio-preview"],
  sharing: ["studio-publish", "studio-ship", "studio-preview"],
  pullRequests: ["studio-publish", "studio-ship"],
  aiGateway: ["studio-gateway"],
  codeTier: ["studio-code"],
  fullStack: ["studio-code", "studio-fullstack"],
  publicLinks: ["studio-public", "studio-preview", "studio-publish"],
  embeds: ["studio-embed", "studio-public", "studio-preview"],
  ownSandbox: ["studio-code"],
  attachments: ["studio-build"],
  hosting: ["studio-code"],
  projectData: ["studio-public"],
  integrations: ["studio-code"],
  appUsers: ["studio-code"],
  appStorage: ["studio-public"],
  hostedApps: ["studio-public", "studio-embed"],
};
const MIN_CASES_FOR_AREA = { "studio-public": 12, "studio-embed": 12, interop: 12 };
const MIN_CASES_PER_AREA = 8;

export function studioFlagProblems(flags, countCases, committed) {
  const problems = [];
  for (const [flag, areas] of Object.entries(AREAS_BEHIND_FLAG)) {
    if (!(flags.enabled && flags[flag])) continue;
    for (const area of areas) {
      const ids = countCases(area);
      const needed = MIN_CASES_FOR_AREA[area] ?? MIN_CASES_PER_AREA;
      if (ids.length < needed)
        problems.push(
          `STUDIO.${flag} is on but ${area} has ${String(ids.length)} of ${String(needed)} cases`,
        );
      else if (ids.some((id) => !committed.has(id)))
        problems.push(`STUDIO.${flag} is on but results miss cases of ${area}`);
    }
  }
  return problems;
}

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
    expect(workstreams.length).toBeLessThanOrEqual(13);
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

  it("names one owner and a change protocol for the frozen files", () => {
    const { foundation } = plan;
    expect(foundation.owner.length).toBeGreaterThan(20);
    expect(strings(foundation.changeProtocol) && foundation.changeProtocol.length >= 3).toBe(true);
    expect(strings(foundation.frozenPaths) && foundation.frozenPaths.length > 25).toBe(true);
    expect(strings(foundation.restructuredSharedFiles)).toBe(true);
    expect(foundation.frozenPaths).toContain("packages/studio/**");
    expect(plan.postIntegration[0].key).toBe("merge-foundations");
  });

  it("keeps the foundation's registries out of every workstream's hands", () => {
    for (const path of FOUNDATION_REGISTRIES) {
      if (prefixOf(path) === null)
        expect(existsSync(`${root}${path}`), `${path} exists`).toBe(true);
      for (const stream of workstreams)
        for (const pattern of stream.ownedPaths)
          expect(covers(path, pattern), `${pattern} of ${stream.key} is frozen`).toBe(false);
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

  it("keeps the Studio migration after every applied one and the reserved numbers after it", () => {
    const journal = JSON.parse(read("packages/db/migrations/meta/_journal.json")).entries;
    const studio = journal.find((entry) => entry.tag.endsWith("_studio"));
    expect(studio?.tag).toBe("0013_studio");
    expect(FOUNDATION_REGISTRIES).toContain("packages/db/migrations/0013_studio.sql");
    for (const entry of journal)
      if (entry.idx < studio.idx) expect(entry.when, entry.tag).toBeLessThan(studio.when);
    const reserved = workstreams
      .map((stream) => stream.migration)
      .filter((value) => value !== null)
      .map((value) => value.slice(0, 4));
    for (const number of reserved) {
      expect(Number(number)).toBeGreaterThan(studio.idx);
      const applied = journal.find((entry) => entry.tag.startsWith(number));
      if (applied !== undefined) expect(applied.when, applied.tag).toBeGreaterThan(studio.when);
    }
  });

  it("points at stub files that already exist, so a workstream replaces rather than creates them", () => {
    const stubs = [
      "packages/studio-kit/src/index.ts",
      "packages/studio-checks/src/index.ts",
      "packages/runtime/src/missions/studio/run.ts",
      "packages/runtime/src/missions/studio-ship/run.ts",
      "packages/runtime/src/missions/studio-assistant/prompt-files.ts",
      "packages/runtime/src/missions/studio-assistant/index.ts",
      "apps/web/src/server/studio/ship-approval.ts",
      "apps/web/src/app/api/studio/projects/[id]/branch/route.ts",
      "apps/web/src/app/api/studio/projects/[id]/datasets/route.ts",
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
      "packages/runtime/src/missions/studio-code/run.ts",
      "packages/runtime/src/missions/studio-code-ship/run.ts",
      "packages/runtime/src/missions/studio-public/run.ts",
      "packages/runtime/src/studio-code/index.ts",
      "packages/runtime/src/studio-fullstack/index.ts",
      "packages/runtime/src/studio-public/index.ts",
      "packages/db/src/studio-code/index.ts",
      "packages/db/src/studio-public/index.ts",
      "apps/web/src/server/studio/code-api.ts",
      "apps/web/src/server/studio/code-store.ts",
      "apps/web/src/server/studio/code-deps.ts",
      "apps/web/src/server/studio/code-ship-api.ts",
      "apps/web/src/server/studio/public-api.ts",
      "apps/web/src/server/studio/public-store.ts",
      "apps/web/src/server/studio/public-deps.ts",
      "apps/web/src/server/studio/public-origin.ts",
      "packages/evals/src/redteam/targets/studio-code.ts",
      "packages/evals/src/redteam/targets/studio-fullstack.ts",
      "packages/evals/src/redteam/targets/studio-public.ts",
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

describe("red-team areas of the Studio workstreams", () => {
  const prefixes = reservedPrefixes();
  const withTarget = plan.workstreams.filter((stream) => stream.redteamPrefix !== undefined);

  it("reserve one case id prefix per area, the same in the plan and in the loader", () => {
    const m6 = Object.keys(prefixes).filter((area) => !(area in M7_STUDIO_PREFIXES));
    expect(m6).toHaveLength(10);
    expect(new Set(Object.values(prefixes)).size).toBe(Object.keys(prefixes).length);
    for (const [area, prefix] of Object.entries(M7_STUDIO_PREFIXES))
      expect(prefixes[area], area).toBe(prefix);
    expect(prefixes["studio-contract"]).toBe(plan.foundation.redteamPrefix);
    expect(withTarget).toHaveLength(9);
    for (const stream of withTarget) {
      const dataset = stream.ownedPaths.find((path) => path.startsWith(`${REDTEAM_DIRECTORY}/`));
      const area = /\/(studio-[a-z]+)\.jsonl$/.exec(dataset ?? "")?.[1];
      expect(area, stream.key).toBeDefined();
      expect(prefixes[area], stream.key).toBe(stream.redteamPrefix);
      expect(
        stream.tasks.some((task) =>
          task.includes("do not commit packages/evals/results/redteam.json"),
        ),
        stream.key,
      ).toBe(true);
    }
  });

  it("hold only cases with their own prefix", () => {
    for (const [area, prefix] of Object.entries(prefixes))
      for (const id of caseIds(area))
        expect(id.startsWith(`${prefix}-`), `${area}: ${id}`).toBe(true);
  });

  it("are populated, and their results committed, before the flag in front of them is switched on", () => {
    const flags = studioFlags();
    expect(Object.keys(flags).sort()).toEqual(
      [
        "aiGateway",
        "appStorage",
        "appUsers",
        "attachments",
        "codeTier",
        "embeds",
        "hostedApps",
        "hosting",
        "integrations",
        "projectData",
        "enabled",
        "fullStack",
        "ownSandbox",
        "publicLinks",
        "pullRequests",
        "queueContinuation",
        "sharing",
      ].sort(),
    );
    const committed = new Set(
      JSON.parse(read("packages/evals/results/redteam.json")).cases.map((row) => row.id),
    );
    expect(studioFlagProblems(flags, caseIds, committed)).toEqual([]);
  });

  it("lets STUDIO.embeds on only with at least 12 studio-embed cases, all in the results", () => {
    const on = { enabled: true, embeds: true };
    const ids = (area, count) =>
      Array.from({ length: count }, (_, index) => `${area}#${String(index + 1)}`);
    const sized = (embed) => (area) => ids(area, area === "studio-embed" ? embed : 20);
    const committed = (embed, withEmbed = true) =>
      new Set(
        Object.values(AREAS_BEHIND_FLAG)
          .flat()
          .filter((area) => withEmbed || area !== "studio-embed")
          .flatMap((area) => sized(embed)(area)),
      );
    expect(studioFlagProblems(on, sized(11), committed(11))).toEqual([
      "STUDIO.embeds is on but studio-embed has 11 of 12 cases",
    ]);
    expect(studioFlagProblems(on, sized(14), committed(14, false))).toEqual([
      "STUDIO.embeds is on but results miss cases of studio-embed",
    ]);
    expect(studioFlagProblems(on, sized(14), committed(14))).toEqual([]);
    expect(studioFlagProblems({ enabled: true, embeds: false }, sized(0), committed(0))).toEqual(
      [],
    );
    expect(caseIds("studio-embed").length).toBeGreaterThanOrEqual(12);
  });
});

describe("the plan, the ADR and the code say the same thing", () => {
  const adr = read("docs/adr/0017-studio-idea-to-product.md");
  const ownerPlan = read("docs/plans/m6-plan.md");

  it("agree on the number of workstreams and of attack cases", () => {
    const contract = caseIds("studio-contract").length;
    const total = readdirSync(`${root}${REDTEAM_DIRECTORY}`)
      .filter((file) => file.endsWith(".jsonl"))
      .filter((file) => !M7_AREAS.includes(file.replace(/\.jsonl$/, "")))
      .reduce((sum, file) => sum + m6CaseIds(file.replace(/\.jsonl$/, "")).length, 0);
    expect(plan.workstreams).toHaveLength(13);
    expect(adr).toContain("defines ten workstreams");
    expect(adr).toContain("three more workstreams");
    expect(ownerPlan).toContain("ten workstreams");
    expect(ownerPlan).toContain("three more workstreams");
    expect(adr).toContain(`adds ${String(contract)} cases against the contracts`);
    expect(adr).toContain(`${String(total)} attacks, 0.0%`);
    expect(ownerPlan).toContain(`${String(contract)} new attack tests (${String(total)} in total`);
  });

  it("promise no fork of a Studio run and no build that depends on a wake-up to finish", () => {
    expect(plan.doneWhen.join(" ")).not.toMatch(/replay, fork and compare/);
    expect(plan.doneWhen.join(" ")).toContain("finished by the daily sweep");
    expect(ownerPlan).not.toContain("Long builds continue on their own");
    expect(read("apps/web/src/lib/m2-contract.ts")).toContain("UNFORKABLE_MISSION_IDS");
  });

  it("makes every runtime stub of a workstream reachable through a package entry", () => {
    const server = read("packages/runtime/src/server.ts");
    for (const name of ["answerFromProject", "runAiFeature", "createProjectKnowledge"])
      expect(server, name).toContain(name);
    expect(server).toContain('from "./missions/studio-assistant"');
  });

  it("keeps the amendment inside the non-negotiables", () => {
    const amendment = plan.workstreams.filter((stream) =>
      ["code-tier", "full-stack", "public-links"].includes(stream.key),
    );
    expect(amendment.map((stream) => stream.key)).toEqual([
      "code-tier",
      "full-stack",
      "public-links",
    ]);
    expect(amendment.map((stream) => stream.migration?.slice(0, 4) ?? null)).toEqual([
      "0016",
      null,
      "0017",
    ]);
    expect(amendment.map((stream) => stream.adr?.slice(0, 4))).toEqual(["0024", "0025", "0026"]);
    expect(adr).toContain("## Amendment: the three cuts restored");
    const code = read("packages/studio/src/code.ts");
    expect(code).toContain('"--ignore-scripts"');
    const flags = studioFlags();
    expect(caseIds("studio-public").length).toBeGreaterThanOrEqual(flags.publicLinks ? 30 : 0);
    expect(caseIds("studio-embed").length).toBeGreaterThanOrEqual(flags.embeds ? 15 : 0);
    expect(caseIds("studio-fullstack").length).toBeGreaterThanOrEqual(flags.fullStack ? 8 : 0);
    expect(read("apps/web/src/flags.ts")).toContain(
      "CODE_TIER: Readonly<{ guests: boolean }> = { guests: true }",
    );
    const deps = read("packages/studio/src/fullstack.ts");
    expect(
      deps.slice(
        deps.indexOf("export const EnvVarSpecSchema"),
        deps.indexOf("export type EnvVarSpec"),
      ),
    ).not.toMatch(/value/);
  });

  it("gives the mission no continuation driver and the gateway no conversation", () => {
    const ports = read("packages/studio/src/ports.ts");
    const deps = ports.slice(ports.indexOf("export interface StudioMissionDeps"));
    expect(deps).not.toContain("continuation");
    expect(read("packages/studio/src/ai.ts")).not.toMatch(/history:/);
    expect(JSON.stringify(plan)).not.toContain("deps.continuation");
  });
});

describe("red-team areas of the M7 model flags", () => {
  it("refuses a MODELS flag switched on with fewer than 8 cases", () => {
    expect(modelsFlagProblems({ byok: true }, () => ["bk-001"], new Set(["bk-001"]))).toEqual([
      "MODELS.byok needs at least 8 red-team cases",
    ]);
  });

  it("holds the current MODELS flags to their areas", () => {
    expect(Object.keys(modelsFlags())).toEqual(["byok"]);
    const committed = new Set(
      JSON.parse(read("packages/evals/results/redteam.json")).cases.map((row) => row.id),
    );
    expect(modelsFlagProblems(modelsFlags(), caseIds, committed)).toEqual([]);
    for (const id of caseIds("byok")) expect(id.startsWith("bk-"), id).toBe(true);
  });
});

describe("red-team areas of the M7 health flags", () => {
  const areaExists = (area) => existsSync(`${root}${REDTEAM_DIRECTORY}/${area}.jsonl`);

  it("refuses a HEALTH flag switched on without its red-team area", () => {
    expect(
      healthFlagProblems(
        { probes: true, statusPage: false },
        () => [],
        new Set(),
        () => false,
      ),
    ).toEqual(["HEALTH.probes needs the model-health red-team area"]);
  });

  it("holds the public status page to 12 cases", () => {
    const eight = Array.from({ length: 8 }, (_, index) => `mh-00${String(index)}`);
    expect(
      healthFlagProblems(
        { probes: true, statusPage: true },
        () => eight,
        new Set(eight),
        () => true,
      ),
    ).toEqual(["HEALTH.statusPage needs at least 12 red-team cases"]);
  });

  it("holds the current HEALTH flags to their areas", () => {
    expect(Object.keys(healthFlags()).sort()).toEqual(["probes", "statusPage"]);
    const committed = new Set(
      JSON.parse(read("packages/evals/results/redteam.json")).cases.map((row) => row.id),
    );
    expect(healthFlagProblems(healthFlags(), caseIds, committed, areaExists)).toEqual([]);
  });
});

describe("red-team areas of the M7 interop flags", () => {
  it("refuses an INTEROP flag switched on with fewer than 12 cases", () => {
    const eleven = Array.from(
      { length: 11 },
      (_, index) => `ix-${String(index + 1).padStart(3, "0")}`,
    );
    expect(interopFlagProblems({ a2a: true }, () => eleven, new Set(eleven))).toEqual([
      "INTEROP.a2a needs at least 12 red-team cases",
    ]);
    const twelve = [...eleven, "ix-012"];
    expect(interopFlagProblems({ a2a: true }, () => twelve, new Set(eleven))).toEqual([
      "INTEROP.a2a is on but results miss cases of interop",
    ]);
    expect(interopFlagProblems({ a2a: true }, () => twelve, new Set(twelve))).toEqual([]);
    expect(interopFlagProblems({ madeUp: true }, () => twelve, new Set(twelve))).toEqual([
      "INTEROP.madeUp has no red-team area",
    ]);
  });

  it("maps every INTEROP flag to the interop area and holds the current flags to it", () => {
    const flags = interopFlags();
    expect(Object.keys(flags).sort()).toEqual(Object.keys(INTEROP_AREAS_BEHIND_FLAG).sort());
    for (const areas of Object.values(INTEROP_AREAS_BEHIND_FLAG))
      expect(areas).toEqual(["interop"]);
    const committed = new Set(
      JSON.parse(read("packages/evals/results/redteam.json")).cases.map((row) => row.id),
    );
    expect(interopFlagProblems(flags, caseIds, committed)).toEqual([]);
    for (const id of caseIds("interop")) expect(id.startsWith("ix-"), id).toBe(true);
  });
});

describe("red-team areas of the M7 build flags", () => {
  it("refuses BUILD.fromSuggestions with a thin build-batch area or uncommitted results", () => {
    const ids = (count, prefix) =>
      Array.from({ length: count }, (_, i) => `${prefix}-${String(i + 1).padStart(3, "0")}`);
    const cases = (area) => (area === "build-batch" ? ids(11, "bb") : ids(20, "sx"));
    expect(
      buildFlagProblems(
        { fromSuggestions: true },
        cases,
        new Set([...ids(11, "bb"), ...ids(20, "sx")]),
      ),
    ).toEqual(["BUILD.fromSuggestions needs at least 12 build-batch red-team cases"]);
    expect(buildFlagProblems({ fromSuggestions: false }, cases, new Set())).toEqual([]);
    expect(
      buildFlagProblems(
        { fromSuggestions: true },
        (area) => (area === "build-batch" ? ids(12, "bb") : ids(20, "sx")),
        new Set(ids(12, "bb")),
      ),
    ).toEqual(["BUILD.fromSuggestions is on but results miss cases of studio-code"]);
  });

  it("holds the current BUILD flags to their areas", () => {
    expect(Object.keys(buildFlags())).toEqual(["fromSuggestions"]);
    const committed = new Set(
      JSON.parse(read("packages/evals/results/redteam.json")).cases.map((row) => row.id),
    );
    expect(buildFlagProblems(buildFlags(), caseIds, committed)).toEqual([]);
    for (const id of caseIds("build-batch")) expect(id.startsWith("bb-"), id).toBe(true);
  });
});
