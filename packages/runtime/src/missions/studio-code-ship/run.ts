import { CAPABILITIES, evaluate, GITHUB_API_HOST, GITHUB_OPEN_PR_TOOL } from "@delegate/policy";
import {
  CodeFilePathSchema,
  STUDIO_ARTIFACT_KINDS,
  STUDIO_FULLSTACK_COPY,
  STUDIO_SHIP_STEP_IDS,
  canonicalJson,
  checkEnvManifest,
  isWritableCodePath,
  type CodeFile,
  type CodeTemplateManifest,
  type EnvCheckIssue,
  type StudioCodeMissionDeps,
  type StudioCodeShipInput,
} from "@delegate/studio";
import { codeFile, codeSourceHash, sha256Hex } from "@delegate/studio/node";

import { RunAbortedError, type RunContext } from "../../agent/context";
import { type PlannedRunOptions } from "../../agent/mission-runner";
import { type SubAgentResult } from "../../agent/subagent";
import { type ExistingArtifact } from "../../durable/checkpoints";
import { type Actor, type RunEvent, type RunEventDraft } from "../../events";
import {
  GitHubApiError,
  GITHUB_LOGIN_PATTERN,
  type FileChange,
  type GitHubAppClient,
  type RepoSession,
} from "../../github/app";
import { createDeployHandoff } from "../../studio-fullstack";
import { type ToolApprovalGate } from "../../tools/approvals";
import { type FindInstallation } from "../ship-a-pr/run";
import { studioCodeShipPlan } from "./plan";

export const STUDIO_CODE_SHIP_NOT_AVAILABLE = {
  code: "studio_code_ship_not_available",
  message: "Going live with a code project is not available yet on this deployment.",
} as const;

export const STUDIO_CODE_SHIP_FAILURES = {
  notFound: { code: "not_found", message: "That code version does not exist in this workspace." },
  notVerified: {
    code: "not_verified",
    message: "Only a version that installed, type-checked, built and passed its tests can go live.",
  },
  integrity: {
    code: "integrity_failed",
    message: "The stored files do not match their hashes, so nothing was pushed.",
  },
  template: {
    code: "template_unavailable",
    message: "The template this version was built from is not available, so it cannot be shipped.",
  },
  notAuthorised: { code: "not_authorised", message: STUDIO_FULLSTACK_COPY.goLiveNeedsGithub },
  notInstalled: {
    code: "github_app_not_installed",
    message: "The Delegate GitHub App is not installed on that repository.",
  },
  noCollaborator: {
    code: "not_a_collaborator",
    message:
      "Your connected GitHub account is not the one that installed the app on that repository.",
  },
  noPushAccess: {
    code: "no_push_access",
    message: "Your GitHub account cannot push to that repository.",
  },
  noGithubApp: {
    code: "github_app_unavailable",
    message: "The GitHub App is not configured on this deployment.",
  },
  github: { code: "github_failed", message: "GitHub did not accept the pull request. Try again." },
  noReviewer: {
    code: "approval_unavailable",
    message: "Nobody can approve the pull request on this deployment, so it was not opened.",
  },
  changed: {
    code: "files_changed",
    message: "The files changed after they were approved, so nothing was pushed.",
  },
} as const;

export const STUDIO_CODE_SHIP_COPY = {
  rejected: "Not shipped: the pull request was not approved.",
  notHuman: "Not shipped: only a person can approve a pull request.",
  consent:
    "Opens one pull request with exactly these files on your repository. Delegate holds none of your keys; you set every value in your own accounts.",
} as const;

export const STUDIO_CODE_SHIP_ACTOR: Actor = { type: "system", id: "studio-code-ship" };

interface Failure {
  code: string;
  message: string;
}
type Outcome = "completed" | "failed";

export interface StudioCodeShipRunDependencies {
  ctx: RunContext;
  input: StudioCodeShipInput;
  deps: StudioCodeMissionDeps | undefined;
  github?: GitHubAppClient | null;
  findInstallation?: FindInstallation;
  approvals?: ToolApprovalGate;
  existingArtifacts?: readonly ExistingArtifact[];
  priorEvents?: readonly RunEvent[];
  run?: Omit<PlannedRunOptions, "plannerPrompt">;
}

export interface ShipFile {
  path: string;
  bytes: Uint8Array;
}

export interface PinnedShipFile {
  path: string;
  sha256: string;
  bytes: number;
}

const ids = STUDIO_SHIP_STEP_IDS;
const TEXT_SOURCE = /\.(?:ts|tsx|js|mjs|cjs)$/;

function shipPath(path: string): boolean {
  const parts = path.split("/");
  return (
    path.length > 0 &&
    path.length <= 200 &&
    parts.every((part) => part !== "" && !part.startsWith(".")) &&
    !parts.includes("node_modules")
  );
}

export function projectFiles(
  manifest: CodeTemplateManifest,
  archive: readonly ShipFile[],
  version: readonly CodeFile[],
): ShipFile[] | null {
  const files = new Map<string, ShipFile>();
  for (const file of archive) {
    if (!shipPath(file.path)) return null;
    files.set(file.path, file);
  }
  for (const file of version) {
    if (
      !CodeFilePathSchema.safeParse(file.path).success ||
      !isWritableCodePath(manifest, file.path)
    )
      return null;
    files.set(file.path, { path: file.path, bytes: new TextEncoder().encode(file.content) });
  }
  return [...files.values()].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}

export function pinShipFiles(files: readonly ShipFile[]): {
  pins: PinnedShipFile[];
  filesHash: string;
} {
  const pins = files.map((file) => ({
    path: file.path,
    sha256: sha256Hex(file.bytes),
    bytes: file.bytes.byteLength,
  }));
  return { pins, filesHash: sha256Hex(canonicalJson(pins)) };
}

export function codeShipApprovalId(filesHash: string): string {
  return `codeship-${filesHash.slice(0, 24)}`;
}

function sourceTexts(files: readonly ShipFile[]): CodeFile[] {
  return files
    .filter((file) => TEXT_SOURCE.test(file.path))
    .map((file) => codeFile(file.path, new TextDecoder().decode(file.bytes)));
}

function envFailure(issues: readonly EnvCheckIssue[]): Failure {
  const literal = issues.some(
    (issue) => issue.code === "secret-literal" || issue.code === "secret-in-client",
  );
  const detail = issues
    .slice(0, 3)
    .map((issue) => issue.detail)
    .join("; ");
  return {
    code: literal ? "secret_in_code" : "env_manifest",
    message:
      `${literal ? STUDIO_FULLSTACK_COPY.secretInCode : STUDIO_FULLSTACK_COPY.envMissing} ${detail}`.slice(
        0,
        500,
      ),
  };
}

function slug(text: string): string {
  const cleaned = text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/, "");
  return cleaned === "" ? "app" : cleaned;
}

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

type Loaded =
  | {
      ok: true;
      manifest: CodeTemplateManifest;
      files: ShipFile[];
      pins: PinnedShipFile[];
      filesHash: string;
      sourceHash: string;
      number: number;
    }
  | { ok: false; failure: Failure; blocked?: boolean };

async function load(mission: StudioCodeMissionDeps, input: StudioCodeShipInput): Promise<Loaded> {
  const stored = await mission.store.getVersion(input.projectId, input.versionId);
  if (stored === null) return { ok: false, failure: STUDIO_CODE_SHIP_FAILURES.notFound };
  if (stored.version.status !== "verified")
    return { ok: false, failure: STUDIO_CODE_SHIP_FAILURES.notVerified };
  if (
    codeSourceHash(stored.files) !== stored.version.sourceHash ||
    stored.files.some((file) => sha256Hex(file.content) !== file.sha256)
  )
    return { ok: false, failure: STUDIO_CODE_SHIP_FAILURES.integrity };
  const manifest = mission.templates.get(stored.version.templateId);
  const archive = manifest === null ? [] : (mission.templates.archive?.(manifest.id) ?? []);
  if (
    manifest === null ||
    archive.length === 0 ||
    manifest.version !== stored.version.templateVersion
  )
    return { ok: false, failure: STUDIO_CODE_SHIP_FAILURES.template };
  const files = projectFiles(manifest, archive, stored.files);
  if (files === null) return { ok: false, failure: STUDIO_CODE_SHIP_FAILURES.integrity };
  const declared = new Set(manifest.env.vars.map((spec) => spec.name));
  const connected =
    (await mission.projectServices?.context(input.projectId).catch(() => null))?.envSpecs ?? [];
  const check = checkEnvManifest(
    { vars: [...manifest.env.vars, ...connected.filter((spec) => !declared.has(spec.name))] },
    sourceTexts(files),
  );
  if (!check.ok) return { ok: false, failure: envFailure(check.issues), blocked: true };
  const { pins, filesHash } = pinShipFiles(files);
  return {
    ok: true,
    manifest,
    files,
    pins,
    filesHash,
    sourceHash: stored.version.sourceHash,
    number: stored.version.number,
  };
}

export async function runStudioCodeShip(deps: StudioCodeShipRunDependencies): Promise<Outcome> {
  const { ctx, input } = deps;
  const runId = ctx.runId;
  const prior: readonly RunEventDraft[] = [...ctx.emitter.history()];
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
        summary: summary.slice(0, 1000),
        artifactIds,
        ...(outcome === "succeeded" ? { checkpoint: checkpoint(summary, artifactIds) } : {}),
      },
    });
  const complete = async (summary: string): Promise<Outcome> => {
    await emit({ runId, type: "run.completed", payload: { summary: summary.slice(0, 1000) } });
    return "completed";
  };

  const mission = deps.deps;
  if (mission === undefined) return fail(STUDIO_CODE_SHIP_NOT_AVAILABLE);
  const login = mission.connectedGithubLogin;

  if (lastOf(prior, "plan.proposed") === undefined) {
    await emit({
      runId,
      type: "plan.proposed",
      payload: { version: 1, steps: studioCodeShipPlan(), source: "default" },
    });
    await emit({
      runId,
      type: "plan.approved",
      payload: {
        version: 1,
        approvedBy: STUDIO_CODE_SHIP_ACTOR,
        reason: "A fixed chain in code: gate, approve, deliver",
      },
    });
  }

  const policyDecision = async (stepId: string) => {
    const decision = evaluate(ctx.policies, {
      workspaceId: ctx.workspaceId,
      runId,
      stepId,
      actor: STUDIO_CODE_SHIP_ACTOR,
      tool: GITHUB_OPEN_PR_TOOL,
      capability: CAPABILITIES.repoWrite,
      grantedCapabilities: [CAPABILITIES.repoWrite, CAPABILITIES.artifactWrite],
      argsSummary: `pull request on ${input.repo}`,
      targetDomain: GITHUB_API_HOST,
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
        tool: GITHUB_OPEN_PR_TOOL,
        decision: decision.decision,
        policyId: decision.policyId,
        reason: decision.reason.slice(0, 500),
      },
    });
    return decision;
  };

  const openSession = async (): Promise<
    { ok: true; session: RepoSession } | { ok: false; failure: Failure }
  > => {
    if (deps.github === null || deps.github === undefined)
      return { ok: false, failure: STUDIO_CODE_SHIP_FAILURES.noGithubApp };
    const [owner, name] = input.repo.split("/");
    if (owner === undefined || name === undefined || deps.findInstallation === undefined)
      return { ok: false, failure: STUDIO_CODE_SHIP_FAILURES.notInstalled };
    try {
      const found = await deps.findInstallation(owner, name);
      if (found === null) return { ok: false, failure: STUDIO_CODE_SHIP_FAILURES.notInstalled };
      const collaborator = found.collaborator;
      if (
        collaborator === null ||
        !GITHUB_LOGIN_PATTERN.test(collaborator) ||
        collaborator.toLowerCase() !== login?.toLowerCase()
      )
        return { ok: false, failure: STUDIO_CODE_SHIP_FAILURES.noCollaborator };
      const session = await deps.github.sessionFor({ owner, name }, found.installationId);
      if (session === null) return { ok: false, failure: STUDIO_CODE_SHIP_FAILURES.notInstalled };
      const access = await session.pushAccess(collaborator);
      if (!access.allowed) return { ok: false, failure: STUDIO_CODE_SHIP_FAILURES.noPushAccess };
      return { ok: true, session };
    } catch (error) {
      if (error instanceof RunAbortedError) throw error;
      return { ok: false, failure: STUDIO_CODE_SHIP_FAILURES.github };
    }
  };

  const writeHandoff = async (
    pullRequestUrl: string,
    manifest: CodeTemplateManifest,
    files: readonly ShipFile[],
  ) => {
    const handoff = createDeployHandoff({
      repository: input.repo,
      pullRequestUrl,
      env: manifest.env,
      files: sourceTexts(files),
    });
    const artifactId = `${runId}_deploy_handoff`;
    await emit({
      runId,
      type: "artifact.created",
      stepId: ids.deliver,
      payload: {
        artifactId,
        kind: STUDIO_ARTIFACT_KINDS.deployHandoff,
        title: "Deploy to Vercel",
        version: 1,
        content: handoff,
      },
    });
    return artifactId;
  };

  const opened = lastOf(prior, "studio.code.ship.opened");
  if (opened !== undefined) {
    if (
      lastOf(
        prior,
        "artifact.created",
        (event) => event.payload.kind === STUDIO_ARTIFACT_KINDS.deployHandoff,
      ) === undefined
    ) {
      const loaded = await load(mission, input);
      if (loaded.ok)
        await writeHandoff(opened.payload.pullRequestUrl, loaded.manifest, loaded.files);
    }
    return complete(`Opened ${opened.payload.pullRequestUrl}.`);
  }

  await start(ids.gate);
  const gated = await load(mission, input);
  if (!gated.ok) {
    await done(ids.gate, gated.failure.message, "failed");
    return gated.blocked === true
      ? complete(`Not shipped: ${gated.failure.message}`)
      : fail(gated.failure);
  }
  const approvalId = codeShipApprovalId(gated.filesHash);
  await done(
    ids.gate,
    `${String(gated.pins.length)} files pinned by SHA-256 (${gated.filesHash.slice(0, 12)}); ${String(gated.manifest.env.vars.length)} environment variable names checked against the code`,
    "succeeded",
  );

  const branch = `delegate/${slug((await mission.store.getProject(input.projectId))?.name ?? "app")}-${runId.slice(0, 8)}`;
  let session: RepoSession | null = null;
  let base = input.base;
  const approved = lastOf(
    prior,
    "studio.code.ship.approved",
    (event) => event.payload.approvalId === approvalId,
  );
  if (approved === undefined) {
    await start(ids.approve);
    const decision = await policyDecision(ids.approve);
    if (decision.decision === "deny" || login === undefined) {
      await done(ids.approve, STUDIO_CODE_SHIP_FAILURES.notAuthorised.message, "failed");
      return fail(STUDIO_CODE_SHIP_FAILURES.notAuthorised);
    }
    const opening = await openSession();
    if (!opening.ok) {
      await done(ids.approve, opening.failure.message, "failed");
      return fail(opening.failure);
    }
    session = opening.session;
    try {
      base = base ?? (await session.defaultBranch());
    } catch (error) {
      if (error instanceof RunAbortedError) throw error;
      await done(ids.approve, STUDIO_CODE_SHIP_FAILURES.github.message, "failed");
      return fail(STUDIO_CODE_SHIP_FAILURES.github);
    }
    if (deps.approvals === undefined) {
      await done(ids.approve, STUDIO_CODE_SHIP_FAILURES.noReviewer.message, "failed");
      return fail(STUDIO_CODE_SHIP_FAILURES.noReviewer);
    }
    const args = {
      repo: input.repo,
      base,
      branch,
      projectId: input.projectId,
      versionId: input.versionId,
      sourceHash: gated.sourceHash,
      filesHash: gated.filesHash,
      env: gated.manifest.env.vars.map((spec) => spec.name),
      files: gated.pins,
    };
    const argsJson = canonicalJson(args);
    const argsSummary = `Open a pull request on ${input.repo} (${branch} → ${base}) with ${String(gated.pins.length)} files, set ${gated.filesHash.slice(0, 12)}`;
    const toolCallId = ctx.nextId("tc");
    await emit({
      runId,
      type: "approval.requested",
      stepId: ids.approve,
      payload: {
        approvalId,
        toolCallId,
        policyId: decision.policyId,
        reason: STUDIO_CODE_SHIP_COPY.consent,
        summary: `${GITHUB_OPEN_PR_TOOL}: ${argsSummary}`.slice(0, 500),
      },
    });
    const resolved = await deps.approvals.decide({
      approvalId,
      toolCallId,
      stepId: ids.approve,
      tool: GITHUB_OPEN_PR_TOOL,
      capability: CAPABILITIES.repoWrite,
      argsSummary,
      argsJson,
      argsSha256: sha256Hex(argsJson),
      policyId: decision.policyId,
      reason: STUDIO_CODE_SHIP_COPY.consent,
    });
    await emit({
      runId,
      type: "approval.resolved",
      stepId: ids.approve,
      payload: {
        approvalId,
        resolution: resolved.resolution,
        resolvedBy: resolved.resolvedBy,
        ...(resolved.note === undefined ? {} : { note: resolved.note.slice(0, 500) }),
      },
    });
    if (resolved.resolution === "rejected") {
      await done(ids.approve, STUDIO_CODE_SHIP_COPY.rejected, "failed");
      return complete(STUDIO_CODE_SHIP_COPY.rejected);
    }
    if (resolved.resolvedBy.type !== "member" && resolved.resolvedBy.type !== "guest") {
      await done(ids.approve, STUDIO_CODE_SHIP_COPY.notHuman, "failed");
      return complete(STUDIO_CODE_SHIP_COPY.notHuman);
    }
    await emit({
      runId,
      type: "studio.code.ship.approved",
      stepId: ids.approve,
      payload: {
        approvalId,
        projectId: input.projectId,
        versionId: input.versionId,
        sourceHash: gated.sourceHash,
        filesHash: gated.filesHash,
        files: gated.pins.length,
        approvedBy: resolved.resolvedBy,
      },
    });
    await done(
      ids.approve,
      `Approved by ${resolved.resolvedBy.type} ${resolved.resolvedBy.id}`,
      "succeeded",
    );
  }

  await start(ids.deliver);
  const deliverPolicy = await policyDecision(ids.deliver);
  if (deliverPolicy.decision === "deny" || login === undefined) {
    await done(ids.deliver, STUDIO_CODE_SHIP_FAILURES.notAuthorised.message, "failed");
    return fail(STUDIO_CODE_SHIP_FAILURES.notAuthorised);
  }
  const again = await load(mission, input);
  if (!again.ok) {
    await done(ids.deliver, again.failure.message, "failed");
    return fail(again.failure);
  }
  if (again.filesHash !== gated.filesHash) {
    await done(ids.deliver, STUDIO_CODE_SHIP_FAILURES.changed.message, "failed");
    return fail(STUDIO_CODE_SHIP_FAILURES.changed);
  }
  if (session === null) {
    const reopened = await openSession();
    if (!reopened.ok) {
      await done(ids.deliver, reopened.failure.message, "failed");
      return fail(reopened.failure);
    }
    session = reopened.session;
  }
  const changes: FileChange[] = again.files.map((file) => ({
    path: file.path,
    mode: "100644",
    content: file.bytes,
  }));
  const projectName = (await mission.store.getProject(input.projectId))?.name ?? "Studio app";
  const toolCallId = ctx.nextId("tc");
  await emit({
    runId,
    type: "tool.called",
    stepId: ids.deliver,
    payload: {
      toolCallId,
      tool: GITHUB_OPEN_PR_TOOL,
      capability: CAPABILITIES.repoWrite,
      argsSummary: `PR ${branch} on ${input.repo}, ${String(changes.length)} pinned files`.slice(
        0,
        280,
      ),
    },
  });
  const startedAt = ctx.now().getTime();
  try {
    const target = base ?? (await session.defaultBranch());
    if (session.branchHead === undefined)
      throw new GitHubApiError(0, "branchHead", "branch heads are not available");
    const baseSha = await session.branchHead(target);
    const names = again.manifest.env.vars.map((spec) => spec.name);
    const pull = await session.openPullRequest({
      baseSha,
      base: target,
      branch,
      title: `Add ${projectName} (version ${String(again.number)}) from Delegate Studio`.slice(
        0,
        200,
      ),
      body: [
        `Generated by Delegate Studio from code version ${String(again.number)} and approved file by file (set ${again.filesHash}).`,
        "",
        STUDIO_FULLSTACK_COPY.noSecrets,
        ...(names.length === 0
          ? []
          : ["", "Environment variables to set:", ...names.map((name) => `- ${name}`)]),
      ].join("\n"),
      message: `Add ${projectName} from Delegate Studio`,
      files: changes,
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
    await emit({
      runId,
      type: "studio.code.ship.opened",
      stepId: ids.deliver,
      payload: {
        pullRequestUrl: pull.url,
        number: pull.number,
        repo: input.repo,
        branch,
        base: target,
        commitSha: pull.commitSha,
      },
    });
    const artifactId = await writeHandoff(pull.url, again.manifest, again.files);
    await done(ids.deliver, `Opened ${pull.url}`, "succeeded", [artifactId]);
    return await complete(`Opened ${pull.url} with ${String(changes.length)} approved files.`);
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
    await done(ids.deliver, STUDIO_CODE_SHIP_FAILURES.github.message, "failed");
    return fail(STUDIO_CODE_SHIP_FAILURES.github);
  }
}
