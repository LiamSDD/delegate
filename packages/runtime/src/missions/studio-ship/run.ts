import {
  CAPABILITIES,
  evaluate,
  GITHUB_API_HOST,
  GITHUB_OPEN_PR_TOOL,
  STUDIO_PUBLISH_TOOL,
} from "@delegate/policy";
import {
  FILE_PATH_PATTERN,
  loadDatasetTables,
  PublishVerdictSchema,
  sharePath,
  STUDIO_ARTIFACT_KINDS,
  STUDIO_COPY,
  STUDIO_QUOTAS,
  STUDIO_SHIP_STEP_IDS,
  StudioShipDecidedPayloadSchema,
  StudioShipRequestedPayloadSchema,
  StudioShipResultSchema,
  type CompileResult,
  type DatasetTables,
  type ProjectFile,
  type Publication,
  type StoreRefusal,
  type StudioMissionDeps,
  type StudioShipDecidedPayload,
  type StudioShipInput,
  type StudioShipRequestedPayload,
  type StudioShipResult,
  type VersionWithSpec,
} from "@delegate/studio";
import { publicationSlug, sha256Hex } from "@delegate/studio/node";

import { RunAbortedError, type RunContext } from "../../agent/context";
import { type PlannedRunOptions } from "../../agent/mission-runner";
import { type SubAgentResult } from "../../agent/subagent";
import { type ExistingArtifact } from "../../durable/checkpoints";
import { type Actor, type RunEventDraft } from "../../events";
import {
  GitHubApiError,
  GITHUB_LOGIN_PATTERN,
  type GitHubAppClient,
  type RepoSession,
} from "../../github/app";
import { type FindInstallation } from "../ship-a-pr/run";
import { STUDIO_NOT_AVAILABLE } from "../studio/run";
import { studioShipPlan } from "./plan";
import {
  fileBytes,
  pinnedChanges,
  safeDirectory,
  studioBranchName,
  studioCommitMessage,
  studioPullRequestBody,
  studioPullRequestTitle,
} from "./pull-request";
import {
  STUDIO_SHIP_CONSENT,
  STUDIO_SHIP_COPY,
  STUDIO_SHIP_FAILURES,
  STUDIO_SHIP_SYSTEM_ACTOR_ID,
  studioShipApprovalId,
  StudioShipVerdictArtifactSchema,
  type ShipPinnedFile,
  type StudioShipVerdictArtifact,
} from "./schema";

export type AwaitStudioShipApproval = (
  request: StudioShipRequestedPayload,
) => Promise<Pick<StudioShipDecidedPayload, "decision" | "decidedBy" | "specHash" | "reason">>;

export interface StudioShipRunDependencies {
  ctx: RunContext;
  input: StudioShipInput;
  studio: StudioMissionDeps | undefined;
  github: GitHubAppClient | null;
  findInstallation?: FindInstallation;
  awaitShipApproval?: AwaitStudioShipApproval;
  existingArtifacts?: readonly ExistingArtifact[];
  run?: Omit<PlannedRunOptions, "plannerPrompt">;
}

export const STUDIO_SHIP_SYSTEM_ACTOR: Actor = { type: "system", id: STUDIO_SHIP_SYSTEM_ACTOR_ID };

const DAY_MS = 86_400_000;
const ids = STUDIO_SHIP_STEP_IDS;
const DecisionSchema = StudioShipDecidedPayloadSchema.pick({
  decision: true,
  decidedBy: true,
  specHash: true,
  reason: true,
});

interface Failure {
  code: string;
  message: string;
}
type Outcome = "completed" | "failed";

const REFUSALS: Partial<Record<StoreRefusal, Failure>> = {
  identity_denied: STUDIO_SHIP_FAILURES.identityDenied,
  not_authorised: STUDIO_SHIP_FAILURES.suspended,
  publication_limit: STUDIO_SHIP_FAILURES.liveLimit,
  not_found: STUDIO_SHIP_FAILURES.notFound,
};

function checkpoint(summary: string, artifacts: string[] = []): SubAgentResult {
  return { summary: summary.slice(0, 1000), findings: [], sources: [], confidence: 1, artifacts };
}

function lastOf<T extends RunEventDraft["type"]>(
  events: readonly RunEventDraft[],
  type: T,
  match: (event: Extract<RunEventDraft, { type: T }>) => boolean = () => true,
): Extract<RunEventDraft, { type: T }> | undefined {
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const event = events[index];
    if (event?.type === type && match(event as Extract<RunEventDraft, { type: T }>))
      return event as Extract<RunEventDraft, { type: T }>;
  }
  return undefined;
}

function kilobytes(bytes: number): string {
  return `${String(Math.max(1, Math.round(bytes / 1024)))} KB`;
}

function pinFiles(files: readonly ProjectFile[]): ShipPinnedFile[] | null {
  const pinned: ShipPinnedFile[] = [];
  for (const file of files) {
    const bytes = fileBytes(file);
    const sha256 = sha256Hex(bytes);
    if (sha256 !== file.sha256 || bytes.byteLength !== file.bytes) return null;
    pinned.push({ path: file.path, sha256, bytes: bytes.byteLength });
  }
  return pinned;
}

function samePins(a: readonly ShipPinnedFile[], b: readonly ShipPinnedFile[]): boolean {
  if (a.length !== b.length) return false;
  const byPath = new Map(b.map((file) => [file.path, file]));
  return a.every((file) => {
    const other = byPath.get(file.path);
    return other?.sha256 === file.sha256 && other.bytes === file.bytes;
  });
}

interface Rebuilt {
  version: VersionWithSpec;
  compiled: Extract<CompileResult, { ok: true }>;
  pinned: ShipPinnedFile[];
  datasets: DatasetTables;
}

type RebuildOutcome = { ok: true; value: Rebuilt } | { ok: false; failure: Failure };

async function rebuild(studio: StudioMissionDeps, input: StudioShipInput): Promise<RebuildOutcome> {
  const version = await studio.store.getVersion(input.projectId, input.versionId);
  if (version === null) return { ok: false, failure: STUDIO_SHIP_FAILURES.notFound };
  if (version.status === "scaffold") return { ok: false, failure: STUDIO_SHIP_FAILURES.scaffold };
  const datasets = await loadDatasetTables(version.spec, (sha256) =>
    studio.store.getBlob(input.projectId, sha256),
  );
  if (datasets.missing.length > 0) return { ok: false, failure: STUDIO_SHIP_FAILURES.datasets };
  const compiled = studio.compiler.compile(version.spec, "export", { datasets: datasets.tables });
  if (!compiled.ok) return { ok: false, failure: STUDIO_SHIP_FAILURES.compile };
  const pinned = pinFiles(compiled.files);
  if (pinned === null) return { ok: false, failure: STUDIO_SHIP_FAILURES.integrity };
  return { ok: true, value: { version, compiled, pinned, datasets: datasets.tables } };
}

function integrityProblem(rebuilt: Rebuilt, kitVersion: string): string | null {
  const { version, compiled } = rebuilt;
  if (compiled.manifest.specHash !== version.specHash)
    return "The rebuilt spec hash differs from the stored version's.";
  if (kitVersion === version.kitVersion && compiled.manifest.outputHash !== version.outputHash)
    return `The kit is the version's own (${kitVersion}) but the rebuilt output hash differs from the stored one.`;
  return null;
}

export async function runStudioShip(deps: StudioShipRunDependencies): Promise<Outcome> {
  const { ctx, input } = deps;
  const runId = ctx.runId;
  const prior = [...ctx.emitter.history()];
  const emit = (event: RunEventDraft) => ctx.emitter.emit(event);
  const fail = async (error: Failure): Promise<Outcome> => {
    await emit({ runId, type: "run.failed", payload: { error: { ...error } } });
    return "failed";
  };
  const start = (stepId: string) => emit({ runId, type: "step.started", stepId, payload: {} });
  const done = (
    stepId: string,
    summary: string,
    outcome: "succeeded" | "failed",
    artifactIds: string[] = [],
  ) =>
    emit({
      runId,
      type: "step.completed",
      stepId,
      payload: {
        outcome,
        summary,
        artifactIds,
        ...(outcome === "succeeded" ? { checkpoint: checkpoint(summary, artifactIds) } : {}),
      },
    });
  const result = async (stepId: string, value: StudioShipResult, title: string) => {
    const artifactId = `${runId}_ship_result`;
    await emit({
      runId,
      type: "artifact.created",
      stepId,
      payload: {
        artifactId,
        kind: STUDIO_ARTIFACT_KINDS.shipResult,
        title,
        version: 1,
        content: StudioShipResultSchema.parse(value),
      },
    });
    return artifactId;
  };
  const complete = async (summary: string): Promise<Outcome> => {
    await emit({ runId, type: "run.completed", payload: { summary } });
    return "completed";
  };

  const studio = deps.studio;
  if (studio === undefined) return fail(STUDIO_NOT_AVAILABLE);
  const share = input.target === "share";
  const tool = share ? STUDIO_PUBLISH_TOOL : GITHUB_OPEN_PR_TOOL;
  const capability = share ? CAPABILITIES.sitePublish : CAPABILITIES.repoWrite;
  const login = studio.connectedGithubLogin;

  if (lastOf(prior, "plan.proposed") === undefined) {
    await emit({
      runId,
      type: "plan.proposed",
      payload: { version: 1, steps: studioShipPlan(), source: "default" },
    });
    await emit({
      runId,
      type: "plan.approved",
      payload: {
        version: 1,
        approvedBy: STUDIO_SHIP_SYSTEM_ACTOR,
        reason: "A fixed chain in code: gate, approve, deliver",
      },
    });
  }

  const shipped = lastOf(prior, "studio.shipped");
  if (shipped !== undefined)
    return complete(
      shipped.payload.publication !== undefined
        ? `Shared at ${sharePath(shipped.payload.publication.slug)} until ${shipped.payload.publication.expiresAt}.`
        : `Opened ${shipped.payload.pullRequest?.url ?? "the pull request"}.`,
    );

  const outcomeBase = (verdict: StudioShipVerdictArtifact) => ({
    target: input.target,
    projectId: input.projectId,
    versionId: input.versionId,
    specHash: verdict.specHash,
    outputHash: verdict.outputHash,
    files: verdict.files.filter((file) => FILE_PATH_PATTERN.test(file.path)),
  });

  const policyDecision = async (stepId: string) => {
    const decision = evaluate(ctx.policies, {
      workspaceId: ctx.workspaceId,
      runId,
      stepId,
      actor: STUDIO_SHIP_SYSTEM_ACTOR,
      tool,
      capability,
      grantedCapabilities: [capability, CAPABILITIES.artifactWrite],
      argsSummary: share
        ? `share link for project ${input.projectId}, version ${input.versionId}`
        : `pull request on ${input.repo}`,
      ...(share ? {} : { targetDomain: GITHUB_API_HOST }),
      dataClassification: ctx.classification,
      estimatedCostMicroUsd: 0,
      spentRunMicroUsd: ctx.budget.spent().microUsd,
      spentDayMicroUsd: 0,
    });
    await emit({
      runId,
      type: "policy.decided",
      stepId,
      payload: {
        tool,
        decision: decision.decision,
        policyId: decision.policyId,
        reason: decision.reason.slice(0, 500),
      },
    });
    return decision;
  };

  const notAuthorised = async (
    stepId: string,
    verdict: StudioShipVerdictArtifact,
    reason: string,
  ): Promise<Outcome> => {
    const artifactId = await result(
      stepId,
      { ...outcomeBase(verdict), status: "not_authorised", reason },
      share ? "Share link not allowed" : "Pull request not allowed",
    );
    await done(stepId, "Not allowed for this workspace", "failed", [artifactId]);
    return complete(`Not shipped: ${reason}`);
  };

  // Gate: recompile the stored version and pin the exact bytes.
  let verdict: StudioShipVerdictArtifact | undefined;
  const recorded = lastOf(
    prior,
    "artifact.created",
    (event) => event.payload.kind === STUDIO_ARTIFACT_KINDS.verdict,
  );
  if (recorded !== undefined) {
    const parsed = StudioShipVerdictArtifactSchema.safeParse(recorded.payload.content);
    if (parsed.success) verdict = parsed.data;
  }
  if (verdict === undefined) {
    await start(ids.gate);
    const built = await rebuild(studio, input);
    if (!built.ok) {
      await done(ids.gate, built.failure.message, "failed");
      return fail(built.failure);
    }
    const { version, compiled, pinned, datasets } = built.value;
    const kitVersion = studio.compiler.kitVersion;
    const integrity = integrityProblem(built.value, kitVersion);
    const report = studio.checker.check({
      spec: version.spec,
      files: compiled.files,
      manifest: compiled.manifest,
      datasets,
      round: 0,
    });
    const gated = PublishVerdictSchema.parse(
      studio.gate.evaluate({
        spec: version.spec,
        files: compiled.files,
        manifest: compiled.manifest,
        report,
      }),
    );
    const bound =
      gated.outputHash === compiled.manifest.outputHash &&
      gated.specHash === compiled.manifest.specHash;
    verdict = StudioShipVerdictArtifactSchema.parse({
      target: input.target,
      projectId: input.projectId,
      versionId: input.versionId,
      versionNumber: version.number,
      specHash: compiled.manifest.specHash,
      outputHash: compiled.manifest.outputHash,
      exportHash: compiled.manifest.exportHash,
      kitVersion,
      versionKitVersion: version.kitVersion,
      kitUpdated: kitVersion !== version.kitVersion,
      checks: { gate: report.gate, summary: report.summary },
      verdict: bound ? gated : { ...gated, allowed: false },
      integrity:
        integrity ?? (bound ? null : "The publish verdict names other bytes than this compile."),
      files: pinned,
      bytes: pinned.reduce((sum, file) => sum + file.bytes, 0),
    });
    const verdictId = `${runId}_verdict`;
    await emit({
      runId,
      type: "artifact.created",
      stepId: ids.gate,
      payload: {
        artifactId: verdictId,
        kind: STUDIO_ARTIFACT_KINDS.verdict,
        title:
          verdict.verdict.allowed && verdict.integrity === null
            ? "Publish verdict: allowed"
            : "Publish verdict: blocked",
        version: 1,
        content: verdict,
      },
    });
    if (verdict.integrity !== null || !verdict.verdict.allowed) {
      const blocking = verdict.verdict.findings.filter((finding) => finding.severity === "block");
      const reason =
        verdict.integrity ??
        `${STUDIO_SHIP_COPY.blocked} ${blocking
          .slice(0, 3)
          .map((finding) => finding.detail)
          .join("; ")}`.slice(0, 400);
      const artifactId = await result(
        ids.gate,
        { ...outcomeBase(verdict), status: "blocked", reason: reason.slice(0, 400) },
        "Blocked before approval",
      );
      await done(
        ids.gate,
        verdict.integrity === null
          ? `${String(blocking.length)} blocking finding${blocking.length === 1 ? "" : "s"}`
          : "Integrity check failed",
        "failed",
        [verdictId, artifactId],
      );
      return complete(`Not shipped: ${reason}`.slice(0, 600));
    }
    await done(
      ids.gate,
      `${String(verdict.files.length)} files pinned by SHA-256 (${kilobytes(verdict.bytes)}); checks ${verdict.checks.gate}, publish gate allowed`,
      "succeeded",
      [verdictId],
    );
  } else if (verdict.integrity !== null || !verdict.verdict.allowed) {
    return complete(STUDIO_SHIP_COPY.blocked);
  }

  // Approve: policy, quotas, then one request for exactly these bytes.
  const approvalId = studioShipApprovalId(verdict.outputHash, verdict.specHash);
  const requestedEvent = lastOf(
    prior,
    "studio.ship.requested",
    (event) => event.payload.approvalId === approvalId,
  );
  let request: StudioShipRequestedPayload | undefined =
    requestedEvent === undefined
      ? undefined
      : StudioShipRequestedPayloadSchema.parse(requestedEvent.payload);
  let session: RepoSession | null = null;

  const openSession = async (): Promise<
    { ok: true; session: RepoSession; collaborator: string } | { ok: false; failure: Failure }
  > => {
    if (input.target !== "pull_request") return { ok: false, failure: STUDIO_SHIP_FAILURES.github };
    if (deps.github === null) return { ok: false, failure: STUDIO_SHIP_FAILURES.noGithubApp };
    const [owner, name] = input.repo.split("/");
    if (owner === undefined || name === undefined || deps.findInstallation === undefined)
      return { ok: false, failure: STUDIO_SHIP_FAILURES.notInstalled };
    try {
      const found = await deps.findInstallation(owner, name);
      if (found === null) return { ok: false, failure: STUDIO_SHIP_FAILURES.notInstalled };
      const collaborator = found.collaborator;
      if (collaborator === null || !GITHUB_LOGIN_PATTERN.test(collaborator))
        return { ok: false, failure: STUDIO_SHIP_FAILURES.noCollaborator };
      if (collaborator.toLowerCase() !== login?.toLowerCase())
        return { ok: false, failure: STUDIO_SHIP_FAILURES.noCollaborator };
      const opened = await deps.github.sessionFor({ owner, name }, found.installationId);
      if (opened === null) return { ok: false, failure: STUDIO_SHIP_FAILURES.notInstalled };
      const access = await opened.pushAccess(collaborator);
      if (!access.allowed) return { ok: false, failure: STUDIO_SHIP_FAILURES.noPushAccess };
      return { ok: true, session: opened, collaborator };
    } catch (error) {
      if (error instanceof RunAbortedError) throw error;
      return { ok: false, failure: STUDIO_SHIP_FAILURES.github };
    }
  };

  if (request === undefined) {
    await start(ids.approve);
    const decision = await policyDecision(ids.approve);
    if (decision.decision === "deny" || login === undefined)
      return notAuthorised(
        ids.approve,
        verdict,
        share ? STUDIO_COPY.shareNeedsGithub : STUDIO_SHIP_COPY.pullRequestNeedsGithub,
      );
    let base: string | undefined;
    let branch: string | undefined;
    if (input.target === "pull_request") {
      if (safeDirectory(input.directory) === null) {
        await done(ids.approve, STUDIO_SHIP_FAILURES.path.message, "failed");
        return fail(STUDIO_SHIP_FAILURES.path);
      }
      const opened = await openSession();
      if (!opened.ok) {
        await done(ids.approve, opened.failure.message, "failed");
        return fail(opened.failure);
      }
      session = opened.session;
      try {
        base = input.base ?? (await session.defaultBranch());
      } catch (error) {
        if (error instanceof RunAbortedError) throw error;
        await done(ids.approve, STUDIO_SHIP_FAILURES.github.message, "failed");
        return fail(STUDIO_SHIP_FAILURES.github);
      }
      branch = studioBranchName(
        (await studio.store.getProject(input.projectId))?.name ?? "site",
        runId,
      );
    }
    const allowance = await studio.quotas.takeAll([
      {
        scope: "publish.github-user.day",
        subject: `github:${login.toLowerCase()}`,
        limit: STUDIO_QUOTAS["publish.github-user.day"].limit,
        windowSeconds: STUDIO_QUOTAS["publish.github-user.day"].windowSeconds,
      },
      {
        scope: "publish.workspace.day",
        subject: ctx.workspaceId,
        limit: STUDIO_QUOTAS["publish.workspace.day"].limit,
        windowSeconds: STUDIO_QUOTAS["publish.workspace.day"].windowSeconds,
      },
    ]);
    if (!allowance.allowed) {
      const failure =
        allowance.refused?.scope === "publish.github-user.day"
          ? STUDIO_SHIP_FAILURES.githubUserQuota
          : STUDIO_SHIP_FAILURES.workspaceQuota;
      await done(ids.approve, failure.message, "failed");
      return fail(failure);
    }
    const project = await studio.store.getProject(input.projectId);
    const projectName = project?.name ?? "this project";
    const expiresAt =
      input.target === "share"
        ? new Date(
            Math.min(
              ctx.now().getTime() + input.expiresInDays * DAY_MS,
              project?.expiresAt === null || project?.expiresAt === undefined
                ? Number.POSITIVE_INFINITY
                : Date.parse(project.expiresAt),
            ),
          ).toISOString()
        : undefined;
    request = StudioShipRequestedPayloadSchema.parse({
      approvalId,
      target: input.target,
      projectId: input.projectId,
      versionId: input.versionId,
      specHash: verdict.specHash,
      outputHash: verdict.outputHash,
      kitVersion: verdict.kitVersion,
      title: (input.target === "share"
        ? `Share "${projectName}" version ${String(verdict.versionNumber)} as an unlisted link`
        : `Open a pull request with "${projectName}" version ${String(verdict.versionNumber)} on ${input.repo}`
      ).slice(0, 200),
      reason: STUDIO_SHIP_CONSENT,
      files: verdict.files.length,
      bytes: Math.max(1, verdict.bytes),
      verdictArtifactId: `${runId}_verdict`,
      ...(expiresAt === undefined ? {} : { expiresAt }),
      ...(input.target === "pull_request"
        ? {
            repo: input.repo,
            ...(base === undefined ? {} : { base }),
            ...(branch === undefined ? {} : { branch }),
          }
        : {}),
    });
    await emit({ runId, type: "studio.ship.requested", stepId: ids.approve, payload: request });
  }

  let decided: Pick<StudioShipDecidedPayload, "decision" | "decidedBy" | "specHash" | "reason">;
  const logged = lastOf(
    prior,
    "studio.ship.decided",
    (event) => event.payload.approvalId === approvalId,
  );
  if (logged !== undefined) decided = logged.payload;
  else if (deps.awaitShipApproval === undefined) {
    await done(ids.approve, STUDIO_SHIP_FAILURES.noReviewer.message, "failed");
    return fail(STUDIO_SHIP_FAILURES.noReviewer);
  } else {
    const raw = await deps.awaitShipApproval(request);
    const parsed = DecisionSchema.safeParse(raw);
    decided = parsed.success
      ? parsed.data
      : {
          decision: "rejected",
          decidedBy: STUDIO_SHIP_SYSTEM_ACTOR,
          specHash: request.specHash,
          reason: "The approval decision was not valid.",
        };
  }
  const rejectedResult = async (reason: string): Promise<Outcome> => {
    const artifactId = await result(
      ids.approve,
      { ...outcomeBase(verdict), status: "rejected", reason: reason.slice(0, 400) },
      "Not shipped",
    );
    await done(ids.approve, reason.slice(0, 300), "failed", [artifactId]);
    return complete(reason.startsWith("Not shipped") ? reason : `Not shipped: ${reason}`);
  };
  if (decided.decision === "rejected")
    return rejectedResult(decided.reason ?? STUDIO_SHIP_COPY.rejected);
  if (decided.decidedBy.type !== "member" && decided.decidedBy.type !== "guest")
    return rejectedResult(STUDIO_SHIP_FAILURES.notHuman.message);
  if (decided.specHash !== request.specHash || decided.specHash !== verdict.specHash)
    return rejectedResult(STUDIO_SHIP_FAILURES.otherVersion.message);
  await done(
    ids.approve,
    `Approved by ${decided.decidedBy.type} ${decided.decidedBy.id}`,
    "succeeded",
  );

  // Deliver: re-check the policy, rebuild, compare with the pinned bytes, then ship exactly those.
  await start(ids.deliver);
  const deliverPolicy = await policyDecision(ids.deliver);
  if (deliverPolicy.decision === "deny" || login === undefined)
    return notAuthorised(
      ids.deliver,
      verdict,
      share ? STUDIO_COPY.shareNeedsGithub : STUDIO_SHIP_COPY.pullRequestNeedsGithub,
    );
  const again = await rebuild(studio, input);
  if (!again.ok) {
    await done(ids.deliver, again.failure.message, "failed");
    return fail(again.failure);
  }
  const unchanged =
    integrityProblem(again.value, studio.compiler.kitVersion) === null &&
    again.value.compiled.manifest.specHash === request.specHash &&
    again.value.compiled.manifest.outputHash === request.outputHash &&
    studio.compiler.kitVersion === request.kitVersion &&
    samePins(again.value.pinned, verdict.files);
  if (!unchanged) {
    const artifactId = await result(
      ids.deliver,
      {
        ...outcomeBase(verdict),
        status: "blocked",
        reason: STUDIO_SHIP_FAILURES.integrity.message,
      },
      "Blocked at delivery",
    );
    await done(ids.deliver, "The rebuilt bytes differ from the approved bytes", "failed", [
      artifactId,
    ]);
    return fail(STUDIO_SHIP_FAILURES.integrity);
  }

  if (input.target === "share") {
    const existing = (await studio.store.listPublications(input.projectId)).find(
      (publication) => publication.runId === runId,
    );
    let publication: Publication;
    if (existing !== undefined) publication = existing;
    else {
      const expiresAt = new Date(
        request.expiresAt === undefined
          ? ctx.now().getTime() + input.expiresInDays * DAY_MS
          : Date.parse(request.expiresAt),
      );
      const stored = await studio.store.publish({
        projectId: input.projectId,
        versionId: input.versionId,
        runId,
        specHash: request.specHash,
        outputHash: request.outputHash,
        kitVersion: request.kitVersion,
        slug: publicationSlug(),
        expiresAt,
      });
      if (!stored.ok) {
        const failure = REFUSALS[stored.refusal] ?? STUDIO_SHIP_FAILURES.publishRefused;
        await done(ids.deliver, `Refused: ${stored.refusal}`, "failed");
        return fail(failure);
      }
      publication = stored.value;
    }
    await emit({
      runId,
      type: "studio.shipped",
      stepId: ids.deliver,
      payload: {
        target: "share",
        projectId: input.projectId,
        versionId: input.versionId,
        specHash: publication.specHash,
        outputHash: publication.outputHash,
        publication: {
          publicationId: publication.id,
          slug: publication.slug,
          expiresAt: publication.expiresAt,
        },
      },
    });
    const path = sharePath(publication.slug);
    const artifactId = await result(
      ids.deliver,
      {
        ...outcomeBase(verdict),
        status: "published",
        reason: STUDIO_COPY.shareReports,
        publication: {
          publicationId: publication.id,
          slug: publication.slug,
          path,
          expiresAt: publication.expiresAt,
        },
      },
      "Share link",
    );
    await done(ids.deliver, `Live at ${path} until ${publication.expiresAt}`, "succeeded", [
      artifactId,
    ]);
    return complete(`Shared at ${path} until ${publication.expiresAt}.`);
  }

  const opened = session === null ? await openSession() : { ok: true as const, session };
  if (!opened.ok) {
    await done(ids.deliver, opened.failure.message, "failed");
    return fail(opened.failure);
  }
  const changes = pinnedChanges({
    pinned: verdict.files,
    files: again.value.compiled.files,
    directory: input.directory,
  });
  if (!changes.ok) {
    const failure =
      changes.reason === "path" ? STUDIO_SHIP_FAILURES.path : STUDIO_SHIP_FAILURES.integrity;
    await done(ids.deliver, failure.message, "failed");
    return fail(failure);
  }
  const base = request.base ?? input.base;
  const branch = request.branch;
  if (base === undefined || branch === undefined || opened.session.branchHead === undefined) {
    await done(ids.deliver, STUDIO_SHIP_FAILURES.github.message, "failed");
    return fail(STUDIO_SHIP_FAILURES.github);
  }
  const projectName = (await studio.store.getProject(input.projectId))?.name ?? "Studio site";
  const toolCallId = ctx.nextId("tc");
  await emit({
    runId,
    type: "tool.called",
    stepId: ids.deliver,
    payload: {
      toolCallId,
      tool: GITHUB_OPEN_PR_TOOL,
      capability: CAPABILITIES.repoWrite,
      argsSummary:
        `PR ${branch} → ${base} on ${input.repo}, ${String(changes.changes.length)} pinned files in ${input.directory}/`.slice(
          0,
          280,
        ),
    },
  });
  const startedAt = ctx.now().getTime();
  try {
    const baseSha = await opened.session.branchHead(base);
    const pull = await opened.session.openPullRequest({
      baseSha,
      base,
      branch,
      title: studioPullRequestTitle(projectName, verdict.versionNumber),
      body: studioPullRequestBody({
        projectName,
        directory: input.directory,
        verdict,
        runId,
      }),
      message: studioCommitMessage(projectName, verdict.versionNumber),
      files: changes.changes,
    });
    await emit({
      runId,
      type: "tool.result",
      stepId: ids.deliver,
      payload: {
        toolCallId,
        tool: GITHUB_OPEN_PR_TOOL,
        ok: true,
        summary: `Opened pull request #${String(pull.number)} on ${input.repo}`,
        durationMs: Math.max(0, ctx.now().getTime() - startedAt),
      },
    });
    const pullRequest = {
      url: pull.url,
      number: pull.number,
      repo: input.repo,
      branch,
      base,
      commitSha: pull.commitSha,
    };
    await emit({
      runId,
      type: "studio.shipped",
      stepId: ids.deliver,
      payload: {
        target: "pull_request",
        projectId: input.projectId,
        versionId: input.versionId,
        specHash: verdict.specHash,
        outputHash: verdict.outputHash,
        pullRequest,
      },
    });
    const artifactId = await result(
      ids.deliver,
      {
        ...outcomeBase(verdict),
        status: "pull_request_opened",
        reason: "Approved and opened through the GitHub App from the pinned bytes.",
        pullRequest,
      },
      `Pull request #${String(pull.number)}`,
    );
    await done(ids.deliver, `Opened ${pull.url}`, "succeeded", [artifactId]);
    return await complete(
      `Opened ${pull.url} with ${String(changes.changes.length)} pinned files.`,
    );
  } catch (error) {
    if (error instanceof RunAbortedError) throw error;
    await emit({
      runId,
      type: "tool.result",
      stepId: ids.deliver,
      payload: {
        toolCallId,
        tool: GITHUB_OPEN_PR_TOOL,
        ok: false,
        summary: `${GITHUB_OPEN_PR_TOOL} failed`,
        durationMs: Math.max(0, ctx.now().getTime() - startedAt),
        error: (error instanceof GitHubApiError ? error.message : "network error").slice(0, 300),
      },
    });
    await done(ids.deliver, STUDIO_SHIP_FAILURES.github.message, "failed");
    return fail(STUDIO_SHIP_FAILURES.github);
  }
}
