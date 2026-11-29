import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { VERCEL_FUNCTION_MAX_MS } from "./invocation";

const APP_DIR = path.join(import.meta.dirname, "..", "app");

const RUN_STARTING_HANDLERS = [
  "handleA2aRequest",
  "handleAgentHook",
  "handleGhlAction",
  "handleCreateAgent",
  "handleUpdateAgent",
  "handleRunAgent",
  "handleCreateRun",
  "handleMcp",
  'v1Route("createRun")',
  'v1Route("createAgent")',
  'v1Route("updateAgent")',
  'v1Route("runAgent")',
  'v1Route("chatWithAgent")',
  "handleEmbedMessage",
  "handleImportAgent",
];

const PLAN5_RUN_ROUTES = [
  "a2a/[agentId]/route.ts",
  "a2a/missions/[missionId]/route.ts",
  "api/hooks/agents/[agentId]/route.ts",
  "api/integrations/ghl/action/route.ts",
  "api/agents/route.ts",
  "api/agents/[id]/route.ts",
  "api/v1/agents/route.ts",
  "api/v1/agents/[agentId]/route.ts",
  "api/v1/agents/[agentId]/chat/route.ts",
  "api/embed/agents/[id]/messages/route.ts",
];

function routeFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return routeFiles(full);
    return entry.name === "route.ts" ? [full] : [];
  });
}

function runStartingRoutes(): Map<string, string> {
  const routes = new Map<string, string>();
  for (const file of routeFiles(APP_DIR)) {
    const source = readFileSync(file, "utf8");
    if (RUN_STARTING_HANDLERS.some((marker) => source.includes(marker)))
      routes.set(path.relative(APP_DIR, file).split(path.sep).join("/"), source);
  }
  return routes;
}

function maxDurationSeconds(source: string): number | null {
  const match = /export const maxDuration = (\d+);/.exec(source);
  return match?.[1] === undefined ? null : Number(match[1]);
}

describe("routes that start or continue runs", () => {
  it("find every Plan 5 route that schedules a run", () => {
    const found = [...runStartingRoutes().keys()];
    for (const route of PLAN5_RUN_ROUTES) expect(found).toContain(route);
  });

  it("declare a time limit at least as long as the run slicer's budget", () => {
    const short = [...runStartingRoutes()]
      .map(([route, source]) => ({ route, seconds: maxDurationSeconds(source) }))
      .filter(({ seconds }) => seconds === null || seconds * 1000 < VERCEL_FUNCTION_MAX_MS);
    expect(short).toEqual([]);
  });
});
