import { CAPABILITIES, evaluate } from "@delegate/policy";
import {
  EMBED_COPY,
  EMBED_LIMITS,
  embedApprovalId,
  EmbedScanResultSchema,
  publicScanVerdict,
  STUDIO_ARTIFACT_KINDS,
  STUDIO_EMBED_ACTIVATE_TOOL,
  STUDIO_EMBED_POLICY_ID,
  STUDIO_EMBED_STEP_IDS,
  StudioEmbedResultSchema,
  type BuildFile,
  type Embed,
  type EmbedFilesRefusal,
  type EmbedStatus,
  type EmbedStoreRefusal,
  type PublicApprovalDecision,
  type StudioEmbedInput,
  type StudioEmbedMissionDeps,
  type StudioEmbedResult,
  type StudioEmbedScannedPayload,
} from "@delegate/studio";
import { embedOutputHash } from "@delegate/studio/node";

import { type RunContext } from "../../agent/context";
import { type PlannedRunOptions } from "../../agent/mission-runner";
import { type ExistingArtifact } from "../../durable/checkpoints";
import { type Actor, type RunEvent, type RunEventDraft } from "../../events";
import { studioEmbedPlan } from "./plan";

export const STUDIO_EMBED_NOT_AVAILABLE = {
  code: "studio_embed_not_available",
  message: "Embeds are not available on this deployment.",
} as const;

export const STUDIO_EMBED_APPROVAL_TTL_MS = 30 * 60_000;

export const STUDIO_EMBED_SYSTEM_ACTOR: Actor = { type: "system", id: "studio-embed" };

export const STUDIO_EMBED_FAILURES = {
  originUnset: { code: "embed_origin_unset", message: EMBED_COPY.originUnset },
  notFound: {
    code: "embed_not_found",
    message: "This embed no longer exists, so nothing was activated.",
  },
  revoked: {
    code: "embed_revoked",
    message: `${EMBED_COPY.revoked}, so it cannot be activated again. Create a new embed instead.`,
  },
  staticOnly: { code: "static_only", message: EMBED_COPY.staticOnly },
  versionMissing: {
    code: "embed_version_missing",
    message:
      "This version is no longer stored or has no finished build, so nothing was activated. Build it again and retry.",
  },
  tooLarge: {
    code: "embed_too_large",
    message: `This build is larger than an embed may be (${String(EMBED_LIMITS.maxFiles)} files, ${String(EMBED_LIMITS.maxBytes / 1_048_576)} MB), so nothing was activated.`,
  },
  integrity: {
    code: "embed_integrity",
    message:
      "The files changed after the safety scan, so nothing was activated. Start the embed again to scan the current files.",
  },
  blocked: { code: "embed_scan_blocked", message: EMBED_COPY.scanBlocked },
  policy: {
    code: "embed_policy_denied",
    message: "The policy for this run does not allow activating an embed.",
  },
  noApprover: {
    code: "embed_no_approver",
    message:
      "Activating an embed needs your approval in the Studio workbench, and this run cannot ask for it. Start the embed from the Embed panel.",
  },
  approvalExpired: {
    code: "embed_approval_expired",
    message:
      "The approval request expired after 30 minutes, so nothing was activated. Start the embed again when you are ready.",
  },
  notHuman: {
    code: "embed_approval_not_human",
    message: "Only a person can approve an embed, so nothing was activated. Approve it yourself.",
  },
  notApproved: {
    code: "embed_not_approved",
    message:
      "The database did not find a passing scan and your approval for these exact bytes, so nothing was activated.",
  },
  busy: { code: "embed_busy", message: EMBED_COPY.busy },
} as const;

interface Failure {
  code: string;
  message: string;
}

const FILES_REFUSAL: Readonly<Record<EmbedFilesRefusal, Failure>> = {
  static_only: STUDIO_EMBED_FAILURES.staticOnly,
  not_found: STUDIO_EMBED_FAILURES.versionMissing,
  not_built: STUDIO_EMBED_FAILURES.versionMissing,
  integrity: STUDIO_EMBED_FAILURES.integrity,
};

const STORE_REFUSAL: Readonly<Record<EmbedStoreRefusal, Failure>> = {
  not_found: STUDIO_EMBED_FAILURES.notFound,
  revoked: STUDIO_EMBED_FAILURES.revoked,
  kind_mismatch: STUDIO_EMBED_FAILURES.staticOnly,
  hash_mismatch: STUDIO_EMBED_FAILURES.integrity,
  too_large: STUDIO_EMBED_FAILURES.tooLarge,
  not_scanned: STUDIO_EMBED_FAILURES.notApproved,
  storage_full: STUDIO_EMBED_FAILURES.busy,
  project_limit: STUDIO_EMBED_FAILURES.busy,
  workspace_limit: STUDIO_EMBED_FAILURES.busy,
};

export interface StudioEmbedRunDependencies {
  ctx: RunContext;
  input: StudioEmbedInput;
  deps: StudioEmbedMissionDeps | undefined;
  existingArtifacts?: readonly ExistingArtifact[];
  priorEvents?: readonly RunEvent[];
  run?: Omit<PlannedRunOptions, "plannerPrompt">;
}

export type StudioEmbedOutcome = "completed" | "failed" | "yielded";

export interface StudioEmbedRunResult {
  outcome: StudioEmbedOutcome;
  status: EmbedStatus | null;
}

function lastOf<T extends RunEvent["type"]>(
  events: readonly RunEvent[],
  type: T,
  match: (event: Extract<RunEvent, { type: T }>) => boolean = () => true,
): Extract<RunEvent, { type: T }> | undefined {
  return [...events]
    .reverse()
    .find(
      (event): event is Extract<RunEvent, { type: T }> =>
        event.type === type && match(event as Extract<RunEvent, { type: T }>),
    );
}

function kilobytes(bytes: number): string {
  return `${String(Math.max(1, Math.round(bytes / 1024)))} KB`;
}

function totalBytes(files: readonly BuildFile[]): number {
  return files.reduce((sum, file) => sum + file.bytes.byteLength, 0);
}

export function embedApprovalSummary(input: {
  publicOrigin: string;
  embedId: string;
  origins: readonly string[];
  files: number;
  bytes: number;
  outputHash: string;
}): string {
  return [
    `Serve ${String(input.files)} file${input.files === 1 ? "" : "s"} (${kilobytes(input.bytes)}) at ${input.publicOrigin}/e/${input.embedId}/, framed only by ${input.origins.join(", ")}, until you remove the embed`,
    `Output ${input.outputHash.slice(0, 12)}.`,
  ].join(". ");
}

export async function runStudioEmbed(
  deps: StudioEmbedRunDependencies,
): Promise<StudioEmbedRunResult> {
  const { ctx, input } = deps;
  const runId = ctx.runId;
  const prior = deps.priorEvents ?? [];
  const mission = deps.deps;
  const emit = (event: RunEventDraft) => ctx.emitter.emit(event);
  const finish = async (outcome: StudioEmbedOutcome): Promise<StudioEmbedRunResult> => ({
    outcome,
    status: (await mission?.embeds.get(input.embedId))?.status ?? null,
  });
  const fail = async (error: Failure): Promise<StudioEmbedRunResult> => {
    await emit({ runId, type: "run.failed", payload: { error: { ...error } } });
    return finish("failed");
  };
  const step = {
    start: (stepId: string) => emit({ runId, type: "step.started", stepId, payload: {} }),
    done: (
      stepId: string,
      summary: string,
      outcome: "succeeded" | "failed",
      artifactIds: string[] = [],
    ) =>
      emit({ runId, type: "step.completed", stepId, payload: { outcome, summary, artifactIds } }),
  };
  const record = async (stepId: string, result: StudioEmbedResult, title: string) => {
    const artifactId = `${runId}_embed`;
    await emit({
      runId,
      type: "artifact.created",
      stepId,
      payload: {
        artifactId,
        kind: STUDIO_ARTIFACT_KINDS.embedResult,
        title,
        version: 1,
        content: StudioEmbedResultSchema.parse(result),
      },
    });
    return artifactId;
  };

  if (mission === undefined) return fail(STUDIO_EMBED_NOT_AVAILABLE);
  if (!mission.origin.enabled) return fail(STUDIO_EMBED_FAILURES.originUnset);
  const publicOrigin = mission.origin.origin;
  const ids = STUDIO_EMBED_STEP_IDS;

  if (lastOf(prior, "plan.proposed") === undefined) {
    await emit({
      runId,
      type: "plan.proposed",
      payload: { version: 1, steps: studioEmbedPlan(), source: "default" },
    });
    await emit({
      runId,
      type: "plan.approved",
      payload: {
        version: 1,
        approvedBy: STUDIO_EMBED_SYSTEM_ACTOR,
        reason: "A fixed chain in code",
      },
    });
  }

  const embed: Embed | null = await mission.embeds.get(input.embedId);
  if (embed === null) return fail(STUDIO_EMBED_FAILURES.notFound);
  if (embed.status === "revoked") return fail(STUDIO_EMBED_FAILURES.revoked);
  const versionId = input.versionId ?? embed.versionId;
  if (embed.kind !== "static" || versionId === null) return fail(STUDIO_EMBED_FAILURES.staticOnly);
  const ours = (payload: { embedId: string; versionId: string }) =>
    payload.embedId === embed.id && payload.versionId === versionId;

  if (lastOf(prior, "studio.embed.activated", (event) => ours(event.payload)) !== undefined) {
    await emit({
      runId,
      type: "run.completed",
      payload: { summary: `The embed serves ${publicOrigin}/e/${embed.id}/.` },
    });
    return finish("completed");
  }

  let collected: BuildFile[] | undefined;
  const collect = async (): Promise<BuildFile[] | Failure> => {
    if (collected !== undefined) return collected;
    const result = await mission.files(embed, versionId);
    if (!result.ok) return FILES_REFUSAL[result.refusal];
    if (
      result.files.length === 0 ||
      result.files.length > EMBED_LIMITS.maxFiles ||
      totalBytes(result.files) > EMBED_LIMITS.maxBytes
    )
      return STUDIO_EMBED_FAILURES.tooLarge;
    collected = result.files;
    return collected;
  };
  const sameBytes = async (outputHash: string): Promise<BuildFile[] | Failure> => {
    const files = await collect();
    if (!Array.isArray(files)) return files;
    return embedOutputHash(files) === outputHash ? files : STUDIO_EMBED_FAILURES.integrity;
  };

  let scan: StudioEmbedScannedPayload | undefined = lastOf(prior, "studio.embed.scanned", (event) =>
    ours(event.payload),
  )?.payload;
  if (scan === undefined) {
    await step.start(ids.collect);
    const files = await collect();
    if (!Array.isArray(files)) {
      await step.done(ids.collect, files.message, "failed");
      return fail(files);
    }
    await step.done(
      ids.collect,
      `${String(files.length)} file${files.length === 1 ? "" : "s"}, ${kilobytes(totalBytes(files))}`,
      "succeeded",
    );
    await step.start(ids.scan);
    const outputHash = embedOutputHash(files);
    const parsed = EmbedScanResultSchema.parse(await mission.scanner.scan({ files }));
    scan = {
      embedId: embed.id,
      versionId,
      ...parsed,
      outputHash,
      verdict: parsed.outputHash === outputHash ? publicScanVerdict(parsed.findings) : "blocked",
    };
    await emit({ runId, type: "studio.embed.scanned", stepId: ids.scan, payload: scan });
    if (scan.verdict !== "publish") {
      if (embed.status !== "active") await mission.embeds.setStatus(embed.id, "blocked");
      const artifactId = await record(
        ids.scan,
        {
          embedId: embed.id,
          status: embed.status === "active" ? "active" : "blocked",
          versionId: embed.status === "active" ? embed.versionId : versionId,
          outputHash: embed.status === "active" ? embed.outputHash : null,
          scan: parsed,
        },
        "Embed blocked by the safety scan",
      );
      await step.done(
        ids.scan,
        `${String(scan.findings.length)} finding${scan.findings.length === 1 ? "" : "s"}: ${scan.verdict}`,
        "failed",
        [artifactId],
      );
      return fail(STUDIO_EMBED_FAILURES.blocked);
    }
    await step.done(ids.scan, "The safety scan passed", "succeeded");
  } else if (scan.verdict !== "publish") {
    return fail(STUDIO_EMBED_FAILURES.blocked);
  }

  const approvalId = embedApprovalId(scan.outputHash);
  const requested = lastOf(
    prior,
    "approval.requested",
    (event) => event.payload.approvalId === approvalId,
  );
  let requestedAt = requested === undefined ? ctx.now().getTime() : Date.parse(requested.at);
  if (
    lastOf(prior, "approval.resolved", (event) => event.payload.approvalId === approvalId) ===
    undefined
  ) {
    if (requested === undefined) {
      await step.start(ids.approve);
      const files = await sameBytes(scan.outputHash);
      if (!Array.isArray(files)) {
        await step.done(ids.approve, files.message, "failed");
        return fail(files);
      }
      const decision = evaluate(ctx.policies, {
        workspaceId: ctx.workspaceId,
        runId,
        stepId: ids.approve,
        actor: STUDIO_EMBED_SYSTEM_ACTOR,
        tool: STUDIO_EMBED_ACTIVATE_TOOL,
        capability: CAPABILITIES.sitePublish,
        grantedCapabilities: [CAPABILITIES.sitePublish, CAPABILITIES.artifactWrite],
        argsSummary: `embed ${embed.id} on ${publicOrigin}`,
        dataClassification: ctx.classification,
        estimatedCostMicroUsd: 0,
        spentRunMicroUsd: ctx.budget.spent().microUsd,
        spentDayMicroUsd: 0,
      });
      await emit({
        runId,
        type: "policy.decided",
        stepId: ids.approve,
        payload: {
          tool: STUDIO_EMBED_ACTIVATE_TOOL,
          decision: decision.decision,
          policyId: decision.policyId,
          reason: decision.reason.slice(0, 500),
        },
      });
      if (decision.decision === "deny") {
        await step.done(ids.approve, "Denied by policy", "failed");
        return fail(STUDIO_EMBED_FAILURES.policy);
      }
      if (mission.approvals === undefined) {
        await step.done(ids.approve, "No approver for this run", "failed");
        return fail(STUDIO_EMBED_FAILURES.noApprover);
      }
      const bytes = totalBytes(files);
      await emit({
        runId,
        type: "approval.requested",
        stepId: ids.approve,
        payload: {
          approvalId,
          policyId: STUDIO_EMBED_POLICY_ID,
          reason: EMBED_COPY.consent,
          summary: embedApprovalSummary({
            publicOrigin,
            embedId: embed.id,
            origins: embed.origins,
            files: files.length,
            bytes,
            outputHash: scan.outputHash,
          }),
        },
      });
      requestedAt = ctx.now().getTime();
      await mission.approvals.open({
        kind: "studio-embed",
        approvalId,
        embedId: embed.id,
        projectId: embed.projectId,
        versionId,
        outputHash: scan.outputHash,
        origins: embed.origins,
        files: files.length,
        bytes,
        stepId: ids.approve,
        publicOrigin,
        paths: files.map((entry) => entry.path).sort(),
      });
    }
    const decided: PublicApprovalDecision | null =
      mission.approvals === undefined ? null : await mission.approvals.decision(approvalId);
    if (decided === null) {
      if (ctx.now().getTime() - requestedAt < STUDIO_EMBED_APPROVAL_TTL_MS)
        return finish("yielded");
      await emit({
        runId,
        type: "approval.resolved",
        stepId: ids.approve,
        payload: {
          approvalId,
          resolution: "rejected",
          resolvedBy: STUDIO_EMBED_SYSTEM_ACTOR,
          note: STUDIO_EMBED_FAILURES.approvalExpired.message,
        },
      });
      await step.done(ids.approve, "The approval request expired", "failed");
      return fail(STUDIO_EMBED_FAILURES.approvalExpired);
    }
    const person = decided.decidedBy.type === "guest" || decided.decidedBy.type === "member";
    if (decided.decision === "approved" && !person) {
      await emit({
        runId,
        type: "approval.resolved",
        stepId: ids.approve,
        payload: {
          approvalId,
          resolution: "rejected",
          resolvedBy: STUDIO_EMBED_SYSTEM_ACTOR,
          note: STUDIO_EMBED_FAILURES.notHuman.message,
        },
      });
      await step.done(ids.approve, "Approved by something other than a person", "failed");
      return fail(STUDIO_EMBED_FAILURES.notHuman);
    }
    await emit({
      runId,
      type: "approval.resolved",
      stepId: ids.approve,
      payload: {
        approvalId,
        resolution: decided.decision,
        resolvedBy: decided.decidedBy,
        ...(decided.reason === undefined ? {} : { note: decided.reason.slice(0, 500) }),
      },
    });
    if (decided.decision === "rejected") {
      await step.done(ids.approve, "Not approved", "failed");
      await emit({
        runId,
        type: "run.completed",
        payload: { summary: "Not activated: you decided not to embed this version." },
      });
      return finish("completed");
    }
    await step.done(ids.approve, "Approved by the owner", "succeeded");
  } else {
    const resolved = lastOf(
      prior,
      "approval.resolved",
      (event) => event.payload.approvalId === approvalId,
    );
    if (resolved?.payload.resolution !== "approved") {
      await emit({
        runId,
        type: "run.completed",
        payload: { summary: "Not activated: you decided not to embed this version." },
      });
      return finish("completed");
    }
  }

  await step.start(ids.activate);
  const files = await sameBytes(scan.outputHash);
  if (!Array.isArray(files)) {
    await step.done(ids.activate, files.message, "failed");
    return fail(files);
  }
  const stored = await mission.embeds.activate({
    embedId: embed.id,
    versionId,
    outputHash: scan.outputHash,
    files,
    runId,
  });
  if (!stored.ok) {
    await step.done(ids.activate, `Refused: ${stored.refusal}`, "failed");
    return fail(STORE_REFUSAL[stored.refusal]);
  }
  const bytes = totalBytes(files);
  await emit({
    runId,
    type: "studio.embed.activated",
    stepId: ids.activate,
    payload: {
      embedId: embed.id,
      versionId,
      outputHash: scan.outputHash,
      files: files.length,
      bytes,
    },
  });
  const url = `${publicOrigin}/e/${embed.id}/`;
  const artifactId = await record(
    ids.activate,
    {
      embedId: embed.id,
      status: stored.value.status,
      versionId,
      outputHash: scan.outputHash,
      scan: {
        scannerVersion: scan.scannerVersion,
        outputHash: scan.outputHash,
        verdict: scan.verdict,
        findings: scan.findings,
      },
    },
    "Embed",
  );
  await step.done(ids.activate, `Serving ${url}`, "succeeded", [artifactId]);
  await emit({
    runId,
    type: "run.completed",
    payload: {
      summary: `The embed serves ${url} on ${embed.origins.join(", ")}.`,
    },
  });
  return finish("completed");
}
