import { randomUUID } from "node:crypto";

import { type ChildStartedPayload } from "@delegate/runtime";
import {
  applyOps,
  BASE_SPEC_NAME,
  createBaseSpec,
  DATASET_BLOB_MEDIA_TYPE,
  fillCounts,
  generationMode,
  quotaLimit,
  retryAfterSeconds,
  STUDIO_COPY,
  STUDIO_MISSION_ID,
  STUDIO_QUOTAS,
  StudioCreateInputSchema,
  storageQuotaCost,
  tierLimits,
  type Archetype,
  type ContentPack,
  type CsvUpload,
  type DatasetTable,
  type ProjectManifest,
  type ProjectSpec,
  type QuotaScope,
  type QuotaTake,
  type StoreRefusal,
  type StudioApiErrorCode,
  type StudioAttachmentInput,
  type StudioCreateInput,
  type StudioGuidance,
  type StudioPlan,
  type StudioMissionDeps,
  type StudioTier,
  type Version,
} from "@delegate/studio";
import { scaffoldUnit } from "@delegate/studio/node";

import { advanceAutopilot } from "../autopilot";
import { isRunsPausedError, RUNS_PAUSED_MESSAGE } from "../control/pause";
import type { AppDatabase } from "../db";
import type { DurableDeps } from "../durable";
import {
  appendEvent,
  getRunRecord,
  isTerminalEventType,
  RunAlreadyTerminalError,
  type RunContext,
} from "../runs";
import type { GuestSession } from "../session";
import { contentPackFromRun } from "./content-pack";
import { parseCsv, type ParsedCsv } from "./csv";
import {
  createStudioRun,
  scheduleStudioRun,
  type StudioRunDeps,
  type StudioRunParent,
  type StudioRunRecord,
} from "./start-run";
import { studioIdentity, type StudioIdentity } from "./store";

export interface StudioFailure {
  status: number;
  code: StudioApiErrorCode;
  message: string;
  issues?: string[];
  retryAfterSeconds?: number;
}

export type StudioCreateDeps = Pick<
  StudioRunDeps,
  "registry" | "runner" | "schedule" | "studio" | "shipInstallations"
> & { now?: () => Date };

export interface StudioCreateRequest {
  brief: string;
  archetype?: Archetype;
  fromRunId?: string;
  content?: ContentPack;
  csv?: CsvUpload;
  attachments?: StudioAttachmentInput[];
  guidance?: StudioGuidance;
  plan?: StudioPlan;
}

export interface StudioCreateOptions {
  address: string | null;
  bodyBytes: number;
  ids?: { projectId: string; runId: string; scaffoldVersionId: string };
  parent?: StudioRunParent;
  onSettled?: () => Promise<void>;
}

export interface StudioCreated {
  projectId: string;
  runId: string;
  scaffoldVersionId: string;
  version: Version;
  spec: ProjectSpec;
  manifest: ProjectManifest;
  identity: StudioIdentity;
  studio: StudioMissionDeps;
}

export type StudioCreateResult =
  { ok: true; value: StudioCreated } | { ok: false; failure: StudioFailure };

export const STUDIO_CREATE_COPY = {
  notReady:
    "Studio is switched on here, but its kit, checks or store are not ready, so nothing was built.",
  runner: "Studio needs the live runtime: the simulated dev runner has no Studio script.",
  scaffoldFailed:
    "Studio could not assemble a first version from this description, so nothing was kept. Try describing it in other words.",
  failed: "Studio could not start this build, so nothing was kept. Try again in a moment.",
  storageIpQuota:
    "This network has stored as much in Studio as one day allows. Your projects are saved; try again tomorrow.",
  runActive: "Another build is already running for this project.",
} as const;

export function projectLimitMessage(tier: StudioTier, used: number): string {
  const limit = tierLimits(tier).projects;
  const count = `${String(Math.min(used, limit))} of ${String(limit)} projects`;
  return `This workspace has ${count}, the most it can keep at a time. Download or delete one to start another.`;
}

const REFUSAL_FAILURES: Partial<
  Record<StoreRefusal, Omit<StudioFailure, "message"> & { message?: string }>
> = {
  storage_full: { status: 507, code: "storage_full", message: STUDIO_COPY.storageFull },
  version_limit: { status: 409, code: "limit_reached", message: STUDIO_COPY.versionLimit },
  blob_limit: {
    status: 409,
    code: "limit_reached",
    message: `This project already stores the most tables it can keep. ${STUDIO_COPY.datasetRules}`,
  },
  spec_too_large: {
    status: 413,
    code: "limit_reached",
    message: "This project is larger than Studio can keep. Download it to keep working on it.",
  },
  run_active: { status: 409, code: "run_active", message: STUDIO_CREATE_COPY.runActive },
  not_found: { status: 404, code: "not_found", message: "No such project in this workspace." },
  unchanged: { status: 409, code: "unchanged", message: STUDIO_COPY.unchanged },
};

export function refusalFailure(refusal: StoreRefusal): StudioFailure {
  const known = REFUSAL_FAILURES[refusal];
  return known === undefined
    ? { status: 500, code: "internal", message: STUDIO_CREATE_COPY.failed }
    : {
        status: known.status,
        code: known.code,
        message: known.message ?? STUDIO_CREATE_COPY.failed,
      };
}

export function quotaTake(
  scope: QuotaScope,
  subject: string,
  guest: boolean,
  cost?: number,
): QuotaTake {
  return {
    scope,
    subject,
    limit: quotaLimit(scope, guest),
    windowSeconds: STUDIO_QUOTAS[scope].windowSeconds,
    ...(cost === undefined ? {} : { cost }),
  };
}

export async function takeStudioQuotas(
  studio: Pick<StudioMissionDeps, "quotas">,
  takes: readonly QuotaTake[],
  messages: Partial<Record<QuotaScope, string>>,
  fallback: string,
  now: Date,
): Promise<StudioFailure | null> {
  const decision = await studio.quotas.takeAll(takes);
  if (decision.allowed) return null;
  const refused = decision.refused;
  return {
    status: 429,
    code: "rate_limited",
    message: (refused === null ? undefined : messages[refused.scope]) ?? fallback,
    ...(refused === null ? {} : { retryAfterSeconds: retryAfterSeconds(refused, now.getTime()) }),
  };
}

export const QUOTA_COST_MAX = 1_000;

export function storageCost(bytes: number): number {
  return Math.min(QUOTA_COST_MAX, storageQuotaCost(bytes));
}

export function buildQuotaTakes(
  session: GuestSession,
  address: string | null,
  guest: boolean,
  bytes: number,
): QuotaTake[] {
  return [
    quotaTake("build.workspace.hour", session.workspaceId, guest),
    ...(address === null
      ? []
      : [
          quotaTake("build.ip.day", address, guest),
          quotaTake("storage.ip.day", address, guest, storageCost(bytes)),
        ]),
  ];
}

async function failRun(app: AppDatabase, ctx: RunContext, failure: StudioFailure): Promise<void> {
  try {
    await appendEvent(app, ctx, {
      type: "run.failed",
      payload: {
        error: { code: `studio_${failure.code}`, message: failure.message.slice(0, 500) },
      },
    });
  } catch (error: unknown) {
    if (!(error instanceof RunAlreadyTerminalError)) throw error;
  }
}

function invalid(message: string, issues: string[] = []): StudioFailure {
  return {
    status: 400,
    code: "invalid_request",
    message,
    ...(issues.length === 0 ? {} : { issues }),
  };
}

export async function createStudioProject(
  app: AppDatabase,
  session: GuestSession,
  request: StudioCreateRequest,
  deps: StudioCreateDeps,
  options: StudioCreateOptions,
): Promise<StudioCreateResult> {
  const fail = (failure: StudioFailure): StudioCreateResult => ({ ok: false, failure });
  const now = deps.now?.() ?? new Date();
  const ids = options.ids ?? {
    projectId: randomUUID(),
    runId: randomUUID(),
    scaffoldVersionId: randomUUID(),
  };
  const ctx: RunContext = {
    runId: ids.runId,
    workspaceId: session.workspaceId,
    userId: session.userId,
  };
  const studio = deps.studio === undefined ? undefined : await deps.studio(app, ctx);
  if (studio === undefined)
    return fail({ status: 503, code: "not_available", message: STUDIO_CREATE_COPY.notReady });
  const identity = await studioIdentity(app, session);
  const guest = identity.tier === "guest";

  const quota = await takeStudioQuotas(
    studio,
    buildQuotaTakes(session, options.address, guest, options.bodyBytes),
    { "storage.ip.day": STUDIO_CREATE_COPY.storageIpQuota },
    STUDIO_COPY.buildQuota,
    now,
  );
  if (quota !== null) return fail(quota);

  let parsed: ParsedCsv | undefined;
  if (request.csv !== undefined) {
    const result = parseCsv(request.csv.name, request.csv.text);
    if (!result.ok) return fail(invalid(result.message, [STUDIO_COPY.datasetRules]));
    parsed = result.value;
  }
  let content = request.content;
  if (request.fromRunId !== undefined) {
    const pack = await contentPackFromRun(app, session, request.fromRunId);
    if (!pack.ok) return fail(invalid(pack.message));
    content = pack.pack ?? undefined;
  }

  const archetype = request.archetype ?? studio.scaffolder.detectArchetype(request.brief);
  const project = await studio.store.createProject({
    id: ids.projectId,
    name: BASE_SPEC_NAME,
    archetype,
  });
  if (!project.ok) {
    if (project.refusal === "project_limit") {
      const used = (await studio.store.listProjects(50)).filter(
        (entry) => entry.status === "active",
      ).length;
      return fail({
        status: 409,
        code: "limit_reached",
        message: projectLimitMessage(identity.tier, used),
      });
    }
    return fail(refusalFailure(project.refusal));
  }

  let run: StudioRunRecord | undefined;
  const compensate = async (failure: StudioFailure): Promise<StudioCreateResult> => {
    await studio.store.archiveProject(ids.projectId).catch(() => false);
    if (run !== undefined) {
      await studio.store.releaseRun(ids.projectId, ids.runId).catch(() => undefined);
      await failRun(app, run.ctx, failure).catch(() => undefined);
    }
    return fail(failure);
  };

  try {
    const input: StudioCreateInput = StudioCreateInputSchema.parse({
      mode: "create",
      projectId: ids.projectId,
      scaffoldVersionId: ids.scaffoldVersionId,
      brief: request.brief,
      ...(request.archetype === undefined ? {} : { archetype: request.archetype }),
      ...(content === undefined ? {} : { content }),
      ...(parsed === undefined ? {} : { datasets: [parsed.dataset] }),
      ...(request.attachments === undefined || request.attachments.length === 0
        ? {}
        : { attachments: request.attachments }),
      ...(request.guidance === undefined ? {} : { guidance: request.guidance }),
      ...(request.plan === undefined ? {} : { plan: request.plan }),
    });
    let created: Awaited<ReturnType<typeof createStudioRun>>;
    try {
      created = await createStudioRun(app, session, { missionId: STUDIO_MISSION_ID, input }, deps, {
        runId: ids.runId,
        ...(options.parent === undefined ? {} : { parent: options.parent }),
      });
    } catch (error: unknown) {
      if (isRunsPausedError(error))
        return await compensate({
          status: 409,
          code: "not_available",
          message: RUNS_PAUSED_MESSAGE,
        });
      throw error;
    }
    if (!created.ok)
      return await compensate({
        status: 503,
        code: "not_available",
        message: STUDIO_CREATE_COPY.runner,
      });
    run = created.run;

    const claimed = await studio.store.claimRun(ids.projectId, ids.runId);
    if (!claimed.ok) return await compensate(refusalFailure(claimed.refusal));

    const tables = new Map<string, DatasetTable>();
    if (parsed !== undefined) {
      const stored = await studio.store.putBlob(ids.projectId, parsed.blob);
      if (!stored.ok) return await compensate(refusalFailure(stored.refusal));
      tables.set(parsed.blob.sha256, parsed.table);
    }

    const scaffoldInput = {
      projectId: ids.projectId,
      brief: request.brief,
      ...(request.archetype === undefined ? {} : { archetype: request.archetype }),
      ...(content === undefined ? {} : { content }),
      ...(parsed === undefined ? {} : { datasets: [parsed.dataset] }),
    };
    const scaffolded = studio.scaffolder.scaffold(scaffoldInput);
    const applied = applyOps(
      createBaseSpec({ projectId: ids.projectId, kitVersion: studio.compiler.kitVersion }),
      scaffolded.ops,
    );
    if (!applied.ok)
      return await compensate({
        status: 500,
        code: "internal",
        message: STUDIO_CREATE_COPY.scaffoldFailed,
      });
    const spec = applied.spec;
    await appendEvent(app, run.ctx, {
      type: "studio.unit.settled",
      payload: scaffoldUnit(scaffoldInput, scaffolded),
    });

    const compiled = studio.compiler.compile(spec, "preview", { datasets: tables });
    if (!compiled.ok)
      return await compensate({
        status: 500,
        code: "internal",
        message: STUDIO_CREATE_COPY.scaffoldFailed,
      });
    const report = studio.checker.check({
      spec,
      files: compiled.files,
      manifest: compiled.manifest,
      datasets: tables,
      brief: scaffolded.brief,
      round: 0,
    });
    const counts = fillCounts(spec);
    const committed = await studio.store.commitVersion({
      id: ids.scaffoldVersionId,
      projectId: ids.projectId,
      parentVersionId: null,
      runId: ids.runId,
      label: STUDIO_COPY.scaffold.badge,
      spec,
      specHash: compiled.manifest.specHash,
      outputHash: compiled.manifest.outputHash,
      kitVersion: compiled.manifest.kitVersion,
      mode: generationMode(counts),
      status: "scaffold",
      checks: report.summary,
    });
    if (!committed.ok) return await compensate(refusalFailure(committed.refusal));
    const version = committed.value;
    await appendEvent(app, run.ctx, {
      type: "studio.version.committed",
      payload: {
        projectId: ids.projectId,
        versionId: version.id,
        number: version.number,
        parentVersionId: null,
        specHash: version.specHash,
        outputHash: version.outputHash,
        kitVersion: version.kitVersion,
        mode: version.mode,
        status: version.status,
        blocks: counts,
      },
    });
    await scheduleStudioRun(
      app,
      run,
      deps,
      options.onSettled === undefined ? {} : { onSettled: options.onSettled },
    );
    return {
      ok: true,
      value: {
        projectId: ids.projectId,
        runId: ids.runId,
        scaffoldVersionId: ids.scaffoldVersionId,
        version,
        spec,
        manifest: compiled.manifest,
        identity,
        studio,
      },
    };
  } catch (error: unknown) {
    console.error(
      "studio create failed",
      ids.projectId,
      error instanceof Error ? error.message.slice(0, 200) : "unknown",
    );
    return compensate({ status: 500, code: "internal", message: STUDIO_CREATE_COPY.failed });
  }
}

export const STUDIO_CHILD_COPY = {
  invalid: "The Studio hand-off from the goal brief is not valid, so nothing was built.",
  cancelled: "Cancelled: its Autopilot run ended before this step launched.",
} as const;

export async function launchStudioChild(
  app: AppDatabase,
  parent: RunContext,
  started: ChildStartedPayload,
  deps: DurableDeps,
): Promise<void> {
  const onSettled = () => advanceAutopilot(app, parent.userId, parent.runId, deps);
  const session = { userId: parent.userId, workspaceId: parent.workspaceId };
  const ctx = { runId: started.childRunId, workspaceId: parent.workspaceId, userId: parent.userId };
  const link = { runId: parent.runId, nodeId: started.nodeId };
  const settleWith = async (failure: StudioFailure) => {
    if ((await getRunRecord(app, parent.userId, started.childRunId)) === null) {
      try {
        const created = await createStudioRun(
          app,
          session,
          { missionId: STUDIO_MISSION_ID, input: started.input as StudioCreateInput },
          deps,
          { runId: started.childRunId, parent: link },
        );
        if (!created.ok) return;
      } catch (error: unknown) {
        if (isRunsPausedError(error)) return;
        throw error;
      }
    }
    await failRun(app, ctx, failure);
    await onSettled();
  };
  const owner = await getRunRecord(app, parent.userId, parent.runId);
  if (
    owner === null ||
    (owner.lastEventType !== null && isTerminalEventType(owner.lastEventType))
  ) {
    await settleWith({ status: 409, code: "not_available", message: STUDIO_CHILD_COPY.cancelled });
    return;
  }
  const input = StudioCreateInputSchema.safeParse(started.input);
  if (!input.success) {
    await settleWith(invalid(STUDIO_CHILD_COPY.invalid));
    return;
  }
  let result: StudioCreateResult;
  try {
    result = await createStudioProject(
      app,
      session,
      {
        brief: input.data.brief,
        ...(input.data.archetype === undefined ? {} : { archetype: input.data.archetype }),
        ...(input.data.content === undefined ? {} : { content: input.data.content }),
      },
      deps,
      {
        address: null,
        bodyBytes: new TextEncoder().encode(JSON.stringify(input.data)).byteLength,
        ids: {
          projectId: input.data.projectId,
          runId: started.childRunId,
          scaffoldVersionId: input.data.scaffoldVersionId,
        },
        parent: link,
        onSettled,
      },
    );
  } catch {
    result = {
      ok: false,
      failure: { status: 500, code: "internal", message: STUDIO_CREATE_COPY.failed },
    };
  }
  if (!result.ok) await settleWith(result.failure);
}

export interface StudioBranchOptions {
  address: string | null;
  bodyBytes: number;
}

export interface StudioBranched {
  projectId: string;
  runId: string;
}

export function branchName(source: string): string {
  const suffix = " (branch)";
  return `${source.slice(0, 80 - suffix.length).trimEnd()}${suffix}`;
}

export async function branchStudioProject(
  app: AppDatabase,
  session: GuestSession,
  source: { projectId: string; versionId: string },
  deps: StudioCreateDeps,
  options: StudioBranchOptions,
): Promise<{ ok: true; value: StudioBranched } | { ok: false; failure: StudioFailure }> {
  const fail = (failure: StudioFailure) => ({ ok: false as const, failure });
  const now = deps.now?.() ?? new Date();
  const ids = { projectId: randomUUID(), runId: randomUUID() };
  const ctx: RunContext = {
    runId: ids.runId,
    workspaceId: session.workspaceId,
    userId: session.userId,
  };
  const studio = deps.studio === undefined ? undefined : await deps.studio(app, ctx);
  if (studio === undefined)
    return fail({ status: 503, code: "not_available", message: STUDIO_CREATE_COPY.notReady });
  const project = await studio.store.getProject(source.projectId);
  const version =
    project?.status === "active"
      ? await studio.store.getVersion(source.projectId, source.versionId)
      : null;
  if (project === null || version === null)
    return fail({ status: 404, code: "not_found", message: "No such version in this workspace." });
  const identity = await studioIdentity(app, session);
  const datasetBytes = version.spec.datasets.reduce((sum, dataset) => sum + dataset.bytes, 0);
  const quota = await takeStudioQuotas(
    studio,
    buildQuotaTakes(
      session,
      options.address,
      identity.tier === "guest",
      options.bodyBytes + datasetBytes,
    ),
    { "storage.ip.day": STUDIO_CREATE_COPY.storageIpQuota },
    STUDIO_COPY.buildQuota,
    now,
  );
  if (quota !== null) return fail(quota);

  const created = await studio.store.createProject({
    id: ids.projectId,
    name: branchName(project.name),
    archetype: version.spec.archetype,
  });
  if (!created.ok) {
    if (created.refusal === "project_limit") {
      const used = (await studio.store.listProjects(50)).filter(
        (entry) => entry.status === "active",
      ).length;
      return fail({
        status: 409,
        code: "limit_reached",
        message: projectLimitMessage(identity.tier, used),
      });
    }
    return fail(refusalFailure(created.refusal));
  }
  let run: StudioRunRecord | undefined;
  const compensate = async (failure: StudioFailure) => {
    await studio.store.archiveProject(ids.projectId).catch(() => false);
    if (run !== undefined) {
      await studio.store.releaseRun(ids.projectId, ids.runId).catch(() => undefined);
      await failRun(app, run.ctx, failure).catch(() => undefined);
    }
    return fail(failure);
  };
  try {
    let started: Awaited<ReturnType<typeof createStudioRun>>;
    try {
      started = await createStudioRun(
        app,
        session,
        {
          missionId: STUDIO_MISSION_ID,
          input: {
            mode: "branch",
            projectId: ids.projectId,
            sourceProjectId: source.projectId,
            sourceVersionId: source.versionId,
          },
        },
        deps,
        { runId: ids.runId },
      );
    } catch (error: unknown) {
      if (isRunsPausedError(error))
        return await compensate({
          status: 409,
          code: "not_available",
          message: RUNS_PAUSED_MESSAGE,
        });
      throw error;
    }
    if (!started.ok)
      return await compensate({
        status: 503,
        code: "not_available",
        message: STUDIO_CREATE_COPY.runner,
      });
    run = started.run;
    const claimed = await studio.store.claimRun(ids.projectId, ids.runId);
    if (!claimed.ok) return await compensate(refusalFailure(claimed.refusal));
    for (const dataset of version.spec.datasets) {
      const bytes = await studio.store.getBlob(source.projectId, dataset.blobSha256);
      if (bytes === null)
        return await compensate({
          status: 409,
          code: "invalid_request",
          message: "A table this version shows is no longer stored, so it cannot be branched.",
        });
      const copied = await studio.store.putBlob(ids.projectId, {
        sha256: dataset.blobSha256,
        mediaType: DATASET_BLOB_MEDIA_TYPE,
        bytes,
      });
      if (!copied.ok) return await compensate(refusalFailure(copied.refusal));
    }
    await scheduleStudioRun(app, run, deps);
    return { ok: true as const, value: ids };
  } catch (error: unknown) {
    console.error(
      "studio branch failed",
      ids.projectId,
      error instanceof Error ? error.message.slice(0, 200) : "unknown",
    );
    return compensate({ status: 500, code: "internal", message: STUDIO_CREATE_COPY.failed });
  }
}
