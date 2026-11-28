import { randomUUID } from "node:crypto";

import {
  claimBuildSource,
  createDbBuildQueue,
  listBuildSources,
  releaseBuildSource,
  replaceBuildSource,
  restoreBuildSource,
  runs as runsTable,
  withTenant,
  type BuildSourceClaim,
  type BuildSourceReplaceResult,
} from "@delegate/db";
import {
  AUTOMATION_AUDIT_KIND,
  AutomationAuditSchema,
  BUILD_BATCH_COPY,
  BUILD_BATCH_MISSION_ID,
  BuildBatchInputSchema,
  BuildItemKeySchema,
  childArtifacts,
  foldBuildBatch,
  foldRun,
  plannedNodes,
  trackOf,
  type BuildBatchItem,
  type BuildBatchMissionDeps,
  type BuildChildStatus,
  type BuildStartResult,
  type RunEvent,
} from "@delegate/runtime";
import {
  CODE_PREVIEW_KINDS,
  CodeTemplateIdSchema,
  briefFromOpportunity,
  briefFromPlanStep,
  buildSourceKey,
  pickTemplate,
  type BuildBrief,
  type BuildSource,
  type CodeTemplateId,
  type StudioCodeMissionDeps,
} from "@delegate/studio";
import { and, desc, eq, sql } from "drizzle-orm";
import { z } from "zod";

import { isBuildFromSuggestionsEnabled, isStudioEnabled } from "@/flags";
import { isBuildableStep } from "@/lib/runs/buildable";
import type { BuildRowStatus, BuildStatusResponse } from "@/lib/runs/build-review";

import type { ApiDeps } from "../api";
import type { AppDatabase } from "../db";
import { reviveOrSweep, wakeRun } from "../durable";
import { executeRun } from "../execute-run";
import { createDbLease } from "../leases";
import {
  createRunRecord,
  getRunRecord,
  isTerminalEventType,
  readAllEvents,
  type RunContext,
  type RunRecord,
} from "../runs";
import type { GuestSession } from "../session";
import { beginCodeRequest, codeMissionDeps, startCodeBuild } from "./code-api";
import { studioError, studioSession, type StudioSession } from "./http";
import { studioRunnerUnavailable } from "./start-run";

type Env = Record<string, string | undefined>;

export const BUILD_FROM_COPY = {
  notFound: "That run is not in this workspace.",
  unfinished: "That audit has not finished yet. Build from it once it completes.",
  noItem: "That suggestion is not in this run, or it cannot be built as code.",
  nothing: "This run has no suggestions that can be built as code.",
  closed:
    "Code builds are not available for this workspace yet. The kit still builds a site from this suggestion.",
  busy: BUILD_BATCH_COPY.busy,
} as const;

const RUN_ID = z.uuid();
const RETRY_MS = 10 * 60_000;

export const BuildRequestSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("opportunity"), opportunityId: z.string().min(1).max(40) }),
  z.strictObject({ kind: z.literal("plan-step"), stepId: z.string().min(1).max(80) }),
]);
export type BuildRequest = z.infer<typeof BuildRequestSchema>;

export const BuildAllRequestSchema = z.strictObject({
  keys: z.array(BuildItemKeySchema).min(1).max(8).optional(),
});

export interface BuildableItem {
  key: string;
  source: BuildSource;
  brief: BuildBrief;
}

function item(brief: BuildBrief): BuildableItem {
  return { key: buildSourceKey(brief.source), source: brief.source, brief };
}

function goalOf(record: RunRecord): string | null {
  const goal = record.input.goal;
  return typeof goal === "string" && goal.trim() !== "" ? goal : null;
}

export function buildableItems(record: RunRecord, events: readonly RunEvent[]): BuildableItem[] {
  if (record.mission === AUTOMATION_AUDIT_KIND) {
    const audit = AutomationAuditSchema.safeParse(
      childArtifacts(events).get(AUTOMATION_AUDIT_KIND)?.content,
    );
    if (!audit.success) return [];
    return audit.data.opportunities.map((opportunity) =>
      item(briefFromOpportunity(record.id, opportunity)),
    );
  }
  const state = foldRun(events);
  if (record.mission === "autopilot") {
    const goal = goalOf(record);
    return plannedNodes(trackOf(state.children))
      .filter((node) => isBuildableStep(record.mission, { objective: node.label }, node.missionId))
      .map((node) =>
        item(
          briefFromPlanStep(record.id, {
            id: node.nodeId,
            objective: goal ?? node.label,
            acceptance: [],
          }),
        ),
      );
  }
  return (state.plan?.steps ?? [])
    .filter((step) => isBuildableStep(record.mission, step))
    .map((step) => item(briefFromPlanStep(record.id, step)));
}

function requestedKey(runId: string, request: BuildRequest): string {
  return buildSourceKey(
    request.kind === "opportunity"
      ? { kind: "opportunity", runId, opportunityId: request.opportunityId }
      : { kind: "plan-step", runId, stepId: request.stepId },
  );
}

type SourceRun = { record: RunRecord; items: BuildableItem[] } | { refused: Response };

export function isSourceReady(record: Pick<RunRecord, "mission" | "status">): boolean {
  return record.mission !== AUTOMATION_AUDIT_KIND || record.status === "completed";
}

async function sourceRun(
  app: AppDatabase,
  session: GuestSession,
  runId: string,
  headers: Record<string, string>,
): Promise<SourceRun> {
  const record = RUN_ID.safeParse(runId).success
    ? await getRunRecord(app, session.userId, runId)
    : null;
  if (record?.workspaceId !== session.workspaceId)
    return { refused: studioError(404, "not_found", BUILD_FROM_COPY.notFound, { headers }) };
  if (!isSourceReady(record))
    return { refused: studioError(409, "run_active", BUILD_FROM_COPY.unfinished, { headers }) };
  const events = await readAllEvents(app, session.userId, record.id);
  return { record, items: buildableItems(record, events).slice(0, 8) };
}

export function allowedTemplates(code: StudioCodeMissionDeps, env: Env): CodeTemplateId[] {
  const servers = CODE_PREVIEW_KINDS[code.tier].includes("server");
  return code.templates
    .list()
    .filter((template) => template.output.kind !== "server" || servers)
    .filter((template) => template.id !== "next-fullstack" || isStudioEnabled(env, "fullStack"))
    .map((template) => template.id);
}

export type ItemStart =
  | {
      kind: "started" | "reused";
      runId: string;
      projectId: string;
      templateId: CodeTemplateId;
      reason: string;
    }
  | { kind: "waiting"; code: string; retryAt: string }
  | { kind: "failed"; code: string; status: number; message: string };

interface ItemContext {
  app: AppDatabase;
  session: GuestSession;
  deps: ApiDeps;
  env: Env;
  code: StudioCodeMissionDeps;
  now: () => number;
}

async function claimFreshSource(
  context: Pick<ItemContext, "app" | "session" | "now">,
  claim: BuildSourceClaim,
): Promise<BuildSourceReplaceResult> {
  const { app, session } = context;
  const claimed = await claimBuildSource(app.db, session.userId, claim);
  if (claimed.claimed) return { claimed: true, previous: null };
  const outcome = await codeChildOutcome(app, session.userId, claimed.existing.runId);
  if (outcome !== "failed" && outcome !== "missing") return claimed;
  return replaceBuildSource(app.db, session.userId, claim, {
    runId: claimed.existing.runId,
    claimedBefore: outcome === "missing" ? new Date(context.now() - RETRY_MS) : null,
  });
}

export async function startBuildItem(
  context: ItemContext,
  buildable: BuildableItem,
  onSettled?: () => Promise<void>,
): Promise<ItemStart> {
  const { app, session, deps, env, code } = context;
  const allowed = allowedTemplates(code, env);
  if (allowed.length === 0)
    return { kind: "failed", code: "template", status: 503, message: BUILD_FROM_COPY.closed };
  const pick = pickTemplate(buildable.brief, allowed);
  const runId = randomUUID();
  const projectId = code.newId();
  const claim = {
    workspaceId: session.workspaceId,
    sourceRunId: buildable.source.runId,
    sourceKey: buildable.key,
    runId,
    projectId,
    templateId: pick.templateId,
  };
  const claimed = await claimFreshSource(context, claim);
  if (!claimed.claimed)
    return {
      kind: "reused",
      runId: claimed.existing.runId,
      projectId: claimed.existing.projectId,
      templateId: CodeTemplateIdSchema.parse(claimed.existing.templateId),
      reason: pick.reason,
    };
  const built = await startCodeBuild({ studio: { app, session, headers: {} }, code }, deps, env, {
    brief: buildable.brief.brief,
    templateId: pick.templateId,
    name: buildable.brief.title,
    projectId,
    runId,
    ...(onSettled === undefined ? {} : { onSettled }),
  }).catch(() => ({ ok: false as const, refusal: "store" as const, response: null }));
  if (built.ok)
    return {
      kind: "started",
      runId: built.runId,
      projectId: built.projectId,
      templateId: built.templateId,
      reason: pick.reason,
    };
  await (
    claimed.previous === null
      ? releaseBuildSource(app.db, session.userId, claim)
      : restoreBuildSource(app.db, session.userId, claim, claimed.previous)
  ).catch(() => undefined);
  const retryAt = new Date(context.now() + RETRY_MS).toISOString();
  switch (built.refusal) {
    case "quota":
      return { kind: "waiting", code: "quota", retryAt: built.resetsAt ?? retryAt };
    case "closed":
      return { kind: "failed", code: built.refusal, status: 403, message: BUILD_FROM_COPY.closed };
    case "limited":
      return { kind: "waiting", code: "limited", retryAt };
    case "template":
      return { kind: "failed", code: "template", status: 400, message: BUILD_FROM_COPY.noItem };
    case "runner":
      return { kind: "failed", code: "runner", status: 503, message: BUILD_FROM_COPY.busy };
    case "store": {
      const message =
        built.response === null
          ? BUILD_FROM_COPY.busy
          : await built.response
              .clone()
              .json()
              .then((body: unknown) =>
                z.object({ error: z.object({ message: z.string() }) }).parse(body),
              )
              .then((body) => body.error.message)
              .catch(() => BUILD_FROM_COPY.busy);
      return { kind: "failed", code: "store", status: 409, message };
    }
  }
}

async function codeDepsFor(
  deps: ApiDeps,
  app: AppDatabase,
  session: GuestSession,
  env: Env,
): Promise<StudioCodeMissionDeps | undefined> {
  return codeMissionDeps(
    deps,
    app,
    { runId: randomUUID(), workspaceId: session.workspaceId, userId: session.userId },
    env,
  ).catch(() => undefined);
}

async function codeChildOutcome(
  app: AppDatabase,
  userId: string,
  childRunId: string,
): Promise<BuildChildStatus | "missing"> {
  const record = await getRunRecord(app, userId, childRunId);
  if (record === null) return "missing";
  if (record.lastEventType === null || !isTerminalEventType(record.lastEventType)) return "running";
  const events = await readAllEvents(app, userId, childRunId);
  const committed = events.findLast((event) => event.type === "studio.code.version.committed");
  const status =
    committed?.type === "studio.code.version.committed" ? committed.payload.status : null;
  return status === "verified" || status === "partial" ? status : "failed";
}

export async function codeChildStatus(
  app: AppDatabase,
  userId: string,
  childRunId: string,
): Promise<BuildChildStatus> {
  const outcome = await codeChildOutcome(app, userId, childRunId);
  return outcome === "missing" ? "failed" : outcome;
}

export function buildBatchMissionDeps(
  app: AppDatabase,
  ctx: RunContext,
  deps: ApiDeps,
  env: Env = process.env,
): BuildBatchMissionDeps {
  const session: GuestSession = { userId: ctx.userId, workspaceId: ctx.workspaceId };
  const now = () => (deps.now?.() ?? new Date()).getTime();
  const sources = new Map<string, Promise<BuildableItem[]>>();
  const itemsOf = (runId: string) => {
    const cached = sources.get(runId);
    if (cached !== undefined) return cached;
    const loaded = getRunRecord(app, ctx.userId, runId).then(async (record) =>
      record?.workspaceId === ctx.workspaceId && isSourceReady(record)
        ? buildableItems(record, await readAllEvents(app, ctx.userId, runId))
        : [],
    );
    sources.set(runId, loaded);
    return loaded;
  };
  const wakeBatch = () => wakeRun(app, ctx.userId, ctx.runId, deps);
  return {
    queue: createDbBuildQueue(app.db, ctx.userId, ctx.runId),
    async startBuild(entry: BuildBatchItem): Promise<BuildStartResult> {
      const buildable = (await itemsOf(entry.source.runId)).find(
        (candidate) => candidate.key === entry.key,
      );
      if (buildable === undefined)
        return { failed: { code: "source_gone", message: BUILD_FROM_COPY.noItem } };
      const code = await codeDepsFor(deps, app, session, env);
      if (code === undefined)
        return {
          refused: {
            code: "sandbox_unavailable",
            retryAt: new Date(now() + RETRY_MS).toISOString(),
          },
        };
      const started = await startBuildItem(
        { app, session, deps, env, code, now },
        buildable,
        wakeBatch,
      );
      if (started.kind === "waiting")
        return { refused: { code: started.code, retryAt: started.retryAt } };
      if (started.kind === "failed")
        return { failed: { code: started.code, message: started.message } };
      return {
        childRunId: started.runId,
        projectId: started.projectId,
        templateId: started.templateId,
      };
    },
    childStatus: (childRunId) => codeChildStatus(app, ctx.userId, childRunId),
  };
}

async function readBody<T extends z.ZodType>(
  request: Request,
  schema: T,
  headers: Record<string, string>,
  empty: unknown,
): Promise<z.infer<T> | Response> {
  const text = await request.text().catch(() => "");
  let raw: unknown = empty;
  if (text.trim() !== "")
    try {
      raw = JSON.parse(text);
    } catch {
      raw = undefined;
    }
  const parsed = schema.safeParse(raw);
  if (parsed.success) return parsed.data;
  return studioError(400, "invalid_request", "The request is not valid.", {
    headers,
    issues: parsed.error.issues
      .slice(0, 5)
      .map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`),
  });
}

async function begin(
  request: Request,
  deps: ApiDeps,
  env: Env,
): Promise<{ studio: StudioSession; code: StudioCodeMissionDeps } | Response> {
  if (!isBuildFromSuggestionsEnabled(env))
    return studioError(404, "not_available", "Building from suggestions is not available here.");
  return beginCodeRequest(request, deps, env, true);
}

async function startBatch(
  deps: ApiDeps,
  studio: Pick<StudioSession, "app" | "session" | "headers">,
  sourceRunId: string,
  items: readonly BuildableItem[],
  env: Env,
): Promise<{ batchRunId: string } | Response> {
  const runner = deps.runner();
  if (runner.execution !== "live") return studioRunnerUnavailable(studio.headers);
  const input = BuildBatchInputSchema.parse({
    sourceRunId,
    items: items.map((entry) => ({ key: entry.key, source: entry.source })),
  });
  const { runId } = await createRunRecord(studio.app, studio.session, {
    missionId: BUILD_BATCH_MISSION_ID,
    input,
    execution: runner.execution,
  });
  const ctx: RunContext = {
    runId,
    workspaceId: studio.session.workspaceId,
    userId: studio.session.userId,
  };
  deps.schedule(() =>
    executeRun({
      app: studio.app,
      ctx,
      missionId: BUILD_BATCH_MISSION_ID,
      input,
      runner: runner.run,
      registry: deps.registry,
      autoApprovePlan: true,
      lease: createDbLease(studio.app, ctx),
      buildBatch: buildBatchMissionDeps(studio.app, ctx, deps, env),
    }),
  );
  return { batchRunId: runId };
}

const PRIVATE = { "Cache-Control": "no-store", "X-Robots-Tag": "noindex, nofollow" };

export async function handleBuild(
  request: Request,
  runId: string,
  deps: ApiDeps,
  env: Env = process.env,
): Promise<Response> {
  const started = await begin(request, deps, env);
  if (started instanceof Response) return started;
  const { studio, code } = started;
  const parsed = await readBody(request, BuildRequestSchema, studio.headers, undefined);
  if (parsed instanceof Response) return parsed;
  const source = await sourceRun(studio.app, studio.session, runId, studio.headers);
  if ("refused" in source) return source.refused;
  const key = requestedKey(source.record.id, parsed);
  const buildable = source.items.find((entry) => entry.key === key);
  if (buildable === undefined)
    return studioError(404, "not_found", BUILD_FROM_COPY.noItem, { headers: studio.headers });
  const now = () => (deps.now?.() ?? new Date()).getTime();
  const outcome = await startBuildItem(
    { app: studio.app, session: studio.session, deps, env, code, now },
    buildable,
  );
  const headers = { ...PRIVATE, ...studio.headers };
  if (outcome.kind === "started" || outcome.kind === "reused")
    return Response.json(
      {
        runId: outcome.runId,
        projectId: outcome.projectId,
        templateId: outcome.templateId,
        reused: outcome.kind === "reused",
        reason: outcome.reason,
      },
      { headers },
    );
  if (outcome.kind === "failed")
    return studioError(
      outcome.status,
      outcome.status === 403
        ? "not_authorised"
        : outcome.status === 409
          ? "limit_reached"
          : "sandbox_unavailable",
      outcome.message,
      { headers: studio.headers },
    );
  const batch = await startBatch(deps, studio, source.record.id, [buildable], env);
  if (batch instanceof Response) return batch;
  return Response.json(
    {
      queued: true,
      position: 1,
      batchRunId: batch.batchRunId,
      message: BUILD_BATCH_COPY.waiting(1),
    },
    { status: 202, headers },
  );
}

export async function handleBuildAll(
  request: Request,
  runId: string,
  deps: ApiDeps,
  env: Env = process.env,
): Promise<Response> {
  const started = await begin(request, deps, env);
  if (started instanceof Response) return started;
  const { studio } = started;
  const parsed = await readBody(request, BuildAllRequestSchema, studio.headers, {});
  if (parsed instanceof Response) return parsed;
  const source = await sourceRun(studio.app, studio.session, runId, studio.headers);
  if ("refused" in source) return source.refused;
  const wanted = parsed.keys === undefined ? null : new Set(parsed.keys);
  if (
    wanted !== null &&
    [...wanted].some((key) => !source.items.some((entry) => entry.key === key))
  )
    return studioError(404, "not_found", BUILD_FROM_COPY.noItem, { headers: studio.headers });
  const items =
    wanted === null ? source.items : source.items.filter((entry) => wanted.has(entry.key));
  if (items.length === 0)
    return studioError(400, "invalid_request", BUILD_FROM_COPY.nothing, {
      headers: studio.headers,
    });
  const batch = await startBatch(deps, studio, source.record.id, items, env);
  if (batch instanceof Response) return batch;
  return Response.json(
    { batchRunId: batch.batchRunId, items: items.length },
    { headers: { ...PRIVATE, ...studio.headers } },
  );
}

const BATCHES_READ = 20;

async function batchRunsOf(
  app: AppDatabase,
  userId: string,
  sourceRunId: string,
): Promise<{ id: string; open: boolean }[]> {
  const rows = await withTenant(app.db, userId, (tx) =>
    tx
      .select({ id: runsTable.id, status: runsTable.status })
      .from(runsTable)
      .where(
        and(
          eq(runsTable.mission, BUILD_BATCH_MISSION_ID),
          sql`${runsTable.input}->>'sourceRunId' = ${sourceRunId}`,
        ),
      )
      .orderBy(desc(runsTable.createdAt))
      .limit(BATCHES_READ),
  );
  return rows.map((row) => ({
    id: row.id,
    open: row.status !== "completed" && row.status !== "failed",
  }));
}

const CHILD_STATE: Record<BuildChildStatus, BuildRowStatus["state"]> = {
  running: "building",
  verified: "verified",
  partial: "partial",
  failed: "failed",
};

export async function buildStatus(
  app: AppDatabase,
  session: GuestSession,
  record: RunRecord,
  deps: ApiDeps,
): Promise<BuildStatusResponse> {
  const rows = new Map<string, BuildRowStatus>();
  const batches = await batchRunsOf(app, session.userId, record.id);
  const batchRunId = batches[0]?.id ?? null;
  const read = batches.filter((batch, index) => index === 0 || batch.open).reverse();
  for (const { id, open } of read) {
    if (open) {
      const batch = await getRunRecord(app, session.userId, id);
      if (batch !== null) await reviveOrSweep(app, session.userId, batch, deps);
    }
    for (const entry of foldBuildBatch(await readAllEvents(app, session.userId, id)).items) {
      if (entry.status === "queued")
        rows.set(entry.key, { key: entry.key, state: "queued", position: entry.position });
      else if (entry.status === "expired")
        rows.set(entry.key, { key: entry.key, state: "expired" });
      else if (entry.childRunId === undefined)
        rows.set(entry.key, { key: entry.key, state: "failed" });
    }
  }
  for (const source of await listBuildSources(app.db, session.userId, record.id))
    rows.set(source.sourceKey, {
      key: source.sourceKey,
      state: CHILD_STATE[await codeChildStatus(app, session.userId, source.runId)],
      runId: source.runId,
      projectId: source.projectId,
    });
  return { builds: [...rows.values()], batchRunId };
}

export async function handleBuildStatus(
  request: Request,
  runId: string,
  deps: ApiDeps,
  env: Env = process.env,
): Promise<Response> {
  if (!isBuildFromSuggestionsEnabled(env))
    return studioError(404, "not_available", "Building from suggestions is not available here.");
  const studio = await studioSession(request, deps, { write: false });
  if (studio instanceof Response) return studio;
  const record = RUN_ID.safeParse(runId).success
    ? await getRunRecord(studio.app, studio.session.userId, runId)
    : null;
  if (record?.workspaceId !== studio.session.workspaceId)
    return studioError(404, "not_found", BUILD_FROM_COPY.notFound, { headers: studio.headers });
  return Response.json(await buildStatus(studio.app, studio.session, record, deps), {
    headers: { ...PRIVATE, ...studio.headers },
  });
}
