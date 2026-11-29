import { withTenant } from "@delegate/db";
import { sql } from "drizzle-orm";
import { z } from "zod";

import { missionLabel } from "@/lib/m2-contract";

import type { AppDatabase } from "../db";
import type { GuestSession } from "../session";

export const USAGE_WINDOWS = [7, 30, 90] as const;
export type UsageWindow = (typeof USAGE_WINDOWS)[number];
export const DEFAULT_USAGE_WINDOW: UsageWindow = 30;

export function parseUsageWindow(raw: unknown): UsageWindow {
  const value = typeof raw === "string" ? Number(raw) : NaN;
  return USAGE_WINDOWS.find((days) => days === value) ?? DEFAULT_USAGE_WINDOW;
}

export interface UsageMetrics {
  runs: number;
  modelCalls: number;
  inputTokens: number;
  outputTokens: number;
  estimatedCalls: number;
  fallbacks: number;
  runTimeMs: number;
}

export interface ProjectUsage extends UsageMetrics {
  projectId: string;
  name: string | null;
  kind: "site" | "app" | null;
}

export interface MissionUsageRow extends UsageMetrics {
  mission: string;
  label: string;
}

export interface ModelUsage {
  provider: string;
  model: string;
  runs: number;
  modelCalls: number;
  inputTokens: number;
  outputTokens: number;
  estimatedCalls: number;
  ownKeyCalls: number;
  fallbacksFrom: number;
}

export interface UsageReport {
  windowDays: UsageWindow;
  since: Date;
  now: Date;
  totals: UsageMetrics;
  projects: ProjectUsage[];
  missions: MissionUsageRow[];
  models: ModelUsage[];
}

const whole = z.coerce.number().int().nonnegative();

const runRow = z.object({
  id: z.uuid(),
  mission: z.string(),
  project_id: z.string().nullable(),
  run_ms: whole,
});

const usageRow = z.object({
  run_id: z.uuid(),
  provider: z.string(),
  model: z.string(),
  calls: whole,
  input_tokens: whole,
  output_tokens: whole,
  estimated: whole,
  own_key: whole,
});

const fallbackRow = z.object({
  run_id: z.uuid(),
  provider: z.string(),
  model: z.string(),
  count: whole,
});

const projectRow = z.object({ id: z.uuid(), name: z.string(), kind: z.enum(["site", "app"]) });

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function emptyMetrics(): UsageMetrics {
  return {
    runs: 0,
    modelCalls: 0,
    inputTokens: 0,
    outputTokens: 0,
    estimatedCalls: 0,
    fallbacks: 0,
    runTimeMs: 0,
  };
}

function rows<T extends z.ZodType>(schema: T, result: unknown): z.infer<T>[] {
  return z.object({ rows: z.array(schema) }).parse(result).rows;
}

export function emptyUsageReport(windowDays: UsageWindow, now = new Date()): UsageReport {
  return {
    windowDays,
    since: new Date(now.getTime() - windowDays * 86_400_000),
    now,
    totals: emptyMetrics(),
    projects: [],
    missions: [],
    models: [],
  };
}

export async function usageReport(
  app: AppDatabase,
  session: GuestSession,
  windowDays: UsageWindow,
  now = new Date(),
): Promise<UsageReport> {
  const report = emptyUsageReport(windowDays, now);
  const since = report.since.toISOString();
  const until = now.toISOString();
  const workspace = session.workspaceId;
  const ownEvents = sql`e.seq > coalesce((
    select (origin.payload->'forkedFrom'->>'seededThrough')::int
    from run_events as origin
    where origin.run_id = e.run_id and origin.type = 'run.created'
    limit 1
  ), 0)`;

  const loaded = await withTenant(app.db, session.userId, async (tx) => ({
    runs: rows(
      runRow,
      await tx.execute(sql`
        select r.id, r.mission,
          case when r.input->>'projectId' ~* ${UUID.source} then r.input->>'projectId' end as project_id,
          greatest(0, floor(extract(epoch from (
            coalesce(r.finished_at, ${until}::timestamptz) - coalesce(r.started_at, r.created_at)
          )) * 1000))::bigint as run_ms
        from runs r
        where r.workspace_id = ${workspace} and r.created_at >= ${since}::timestamptz
      `),
    ),
    usage: rows(
      usageRow,
      await tx.execute(sql`
        select e.run_id,
          coalesce(e.payload->>'provider', 'unknown') as provider,
          coalesce(e.payload->>'model', 'unknown') as model,
          count(*) as calls,
          coalesce(sum((e.payload->>'inputTokens')::bigint), 0) as input_tokens,
          coalesce(sum((e.payload->>'outputTokens')::bigint), 0) as output_tokens,
          count(*) filter (where e.payload->>'estimated' = 'true') as estimated,
          count(*) filter (where e.payload->>'ownKey' = 'true') as own_key
        from run_events e join runs r on r.id = e.run_id and r.workspace_id = e.workspace_id
        where e.workspace_id = ${workspace} and e.type = 'usage.updated'
          and r.created_at >= ${since}::timestamptz and ${ownEvents}
        group by e.run_id, 2, 3
      `),
    ),
    fallbacks: rows(
      fallbackRow,
      await tx.execute(sql`
        select e.run_id,
          coalesce(e.payload->'from'->>'provider', 'unknown') as provider,
          coalesce(e.payload->'from'->>'model', 'unknown') as model,
          count(*) as count
        from run_events e join runs r on r.id = e.run_id and r.workspace_id = e.workspace_id
        where e.workspace_id = ${workspace} and e.type = 'model.fallback'
          and r.created_at >= ${since}::timestamptz and ${ownEvents}
        group by e.run_id, 2, 3
      `),
    ),
    projects: rows(
      projectRow,
      await tx.execute(sql`
        select id, name, 'site' as kind from studio_projects where workspace_id = ${workspace}
        union all
        select id, name, 'app' as kind from studio_code_projects where workspace_id = ${workspace}
      `),
    ),
  }));

  const runInfo = new Map(loaded.runs.map((run) => [run.id, run]));
  const perRun = new Map<string, UsageMetrics>();
  for (const run of loaded.runs)
    perRun.set(run.id, { ...emptyMetrics(), runs: 1, runTimeMs: run.run_ms });

  const models = new Map<string, ModelUsage & { runIds: Set<string> }>();
  const modelEntry = (provider: string, model: string) => {
    const key = `${provider}\u0000${model}`;
    let entry = models.get(key);
    if (entry === undefined) {
      entry = {
        provider,
        model,
        runs: 0,
        modelCalls: 0,
        inputTokens: 0,
        outputTokens: 0,
        estimatedCalls: 0,
        ownKeyCalls: 0,
        fallbacksFrom: 0,
        runIds: new Set(),
      };
      models.set(key, entry);
    }
    return entry;
  };

  for (const row of loaded.usage) {
    const run = perRun.get(row.run_id);
    if (run !== undefined) {
      run.modelCalls += row.calls;
      run.inputTokens += row.input_tokens;
      run.outputTokens += row.output_tokens;
      run.estimatedCalls += row.estimated;
    }
    const entry = modelEntry(row.provider, row.model);
    entry.modelCalls += row.calls;
    entry.inputTokens += row.input_tokens;
    entry.outputTokens += row.output_tokens;
    entry.estimatedCalls += row.estimated;
    entry.ownKeyCalls += row.own_key;
    entry.runIds.add(row.run_id);
  }
  for (const row of loaded.fallbacks) {
    const run = perRun.get(row.run_id);
    if (run !== undefined) run.fallbacks += row.count;
    modelEntry(row.provider, row.model).fallbacksFrom += row.count;
  }

  const add = (into: UsageMetrics, from: UsageMetrics) => {
    into.runs += from.runs;
    into.modelCalls += from.modelCalls;
    into.inputTokens += from.inputTokens;
    into.outputTokens += from.outputTokens;
    into.estimatedCalls += from.estimatedCalls;
    into.fallbacks += from.fallbacks;
    into.runTimeMs += from.runTimeMs;
  };

  const names = new Map(loaded.projects.map((project) => [project.id, project]));
  const byProject = new Map<string, ProjectUsage>();
  const byMission = new Map<string, MissionUsageRow>();
  const totals = emptyMetrics();
  for (const [runId, metrics] of perRun) {
    add(totals, metrics);
    const run = runInfo.get(runId);
    if (run === undefined) continue;
    if (run.project_id !== null) {
      const known = names.get(run.project_id);
      const entry = byProject.get(run.project_id) ?? {
        ...emptyMetrics(),
        projectId: run.project_id,
        name: known?.name ?? null,
        kind: known?.kind ?? null,
      };
      add(entry, metrics);
      byProject.set(run.project_id, entry);
      continue;
    }
    const entry = byMission.get(run.mission) ?? {
      ...emptyMetrics(),
      mission: run.mission,
      label: missionLabel(run.mission),
    };
    add(entry, metrics);
    byMission.set(run.mission, entry);
  }

  const heavier = (a: UsageMetrics, b: UsageMetrics) =>
    b.inputTokens + b.outputTokens - (a.inputTokens + a.outputTokens) ||
    b.modelCalls - a.modelCalls ||
    b.runs - a.runs;

  return {
    ...report,
    totals,
    projects: [...byProject.values()].sort(
      (a, b) => heavier(a, b) || (a.name ?? "").localeCompare(b.name ?? ""),
    ),
    missions: [...byMission.values()].sort(
      (a, b) => heavier(a, b) || a.label.localeCompare(b.label),
    ),
    models: [...models.values()]
      .map(({ runIds, ...entry }) => ({ ...entry, runs: runIds.size }))
      .sort(
        (a, b) =>
          b.inputTokens + b.outputTokens - (a.inputTokens + a.outputTokens) ||
          b.modelCalls - a.modelCalls ||
          a.model.localeCompare(b.model),
      ),
  };
}
