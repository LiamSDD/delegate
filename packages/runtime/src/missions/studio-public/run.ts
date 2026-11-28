import { CAPABILITIES, evaluate } from "@delegate/policy";
import {
  loadDatasetTables,
  PUBLIC_LINK_LIMITS,
  PublicationSlugSchema,
  PublicLinkResultSchema,
  PublicScanResultSchema,
  publicScanVerdict,
  STUDIO_ARTIFACT_KINDS,
  STUDIO_PUBLIC_COPY,
  STUDIO_PUBLIC_POLICY_ID,
  STUDIO_PUBLIC_PUBLISH_TOOL,
  STUDIO_PUBLIC_STEP_IDS,
  STUDIO_QUOTAS,
  type PublicApprovalDecision,
  type PublicLinkRefusal,
  type PublicLinkResult,
  type PublicScanResult,
  type QuotaScope,
  type StudioPublicInput,
  type StudioPublicMissionDeps,
} from "@delegate/studio";

import { type RunContext } from "../../agent/context";
import { type PlannedRunOptions } from "../../agent/mission-runner";
import { type ExistingArtifact } from "../../durable/checkpoints";
import { type Actor, type RunEvent, type RunEventDraft } from "../../events";
import { studioPublicPlan } from "./plan";

export const STUDIO_PUBLIC_NOT_AVAILABLE = {
  code: "studio_public_not_available",
  message: "Public links for guests are not available on this deployment.",
} as const;

export const STUDIO_PUBLIC_APPROVAL_TTL_MS = 30 * 60_000;

export const STUDIO_PUBLIC_SYSTEM_ACTOR: Actor = { type: "system", id: "studio-public" };

export const STUDIO_PUBLIC_FAILURES = {
  originUnset: { code: "public_origin_unset", message: STUDIO_PUBLIC_COPY.originUnset },
  kitOnly: { code: "public_kit_only", message: STUDIO_PUBLIC_COPY.kitOnly },
  datasets: {
    code: "public_datasets_missing",
    message:
      "A dataset this page uses is no longer stored, so the page cannot be rebuilt for a public link. Upload the CSV again and try once more.",
  },
  compile: {
    code: "public_compile_failed",
    message:
      "This version could not be rebuilt with the current kit, so it cannot be published. Make a small change to create a new version and try again.",
  },
  integrity: {
    code: "public_integrity",
    message:
      "The rebuilt page does not match the stored version, so nothing was published. Try again from the latest version.",
  },
  blocked: { code: "public_scan_blocked", message: STUDIO_PUBLIC_COPY.scanBlocked },
  privateOnly: { code: "public_scan_private_only", message: STUDIO_PUBLIC_COPY.scanPrivateOnly },
  policy: {
    code: "public_policy_denied",
    message: "The policy for this run does not allow publishing a public link.",
  },
  noApprover: {
    code: "public_no_approver",
    message:
      "Publishing needs your approval in the Studio workbench, and this run cannot ask for it. Start the public link from the Ship tab.",
  },
  approvalExpired: {
    code: "public_approval_expired",
    message:
      "The approval request expired after 30 minutes, so nothing was published. Start the public link again when you are ready.",
  },
  quota: { code: "public_quota", message: STUDIO_PUBLIC_COPY.quota },
  notHuman: {
    code: "public_approval_not_human",
    message:
      "Only a person can approve a public link, so nothing was published. Approve it yourself in the Ship tab.",
  },
} as const;

const REFUSAL_COPY: Readonly<Record<PublicLinkRefusal, { code: string; message: string }>> = {
  origin_unset: STUDIO_PUBLIC_FAILURES.originUnset,
  not_kit_version: STUDIO_PUBLIC_FAILURES.kitOnly,
  scan_failed: STUDIO_PUBLIC_FAILURES.blocked,
  not_approved: {
    code: "public_not_approved",
    message:
      "The database did not find a passing scan and your approval for these exact bytes, so nothing was published.",
  },
  guest_live_limit: {
    code: "public_guest_live_limit",
    message: `You already have ${String(PUBLIC_LINK_LIMITS.livePerGuest)} live public pages. Remove one in the Ship tab, or wait for one to expire.`,
  },
  address_live_limit: {
    code: "public_address_live_limit",
    message: `Your network already has ${String(PUBLIC_LINK_LIMITS.livePerAddress)} live public pages. Remove one, or wait for one to expire.`,
  },
  global_live_limit: {
    code: "public_global_live_limit",
    message:
      "This deployment is hosting as many public pages as it allows right now. Try again later, or download the project.",
  },
  quota: STUDIO_PUBLIC_FAILURES.quota,
  suspended_project: {
    code: "public_suspended",
    message: `${STUDIO_PUBLIC_COPY.suspended} This project cannot be published again while that page is down.`,
  },
  not_found: {
    code: "public_not_found",
    message: "This project or version is no longer available, so nothing was published.",
  },
};

const PUBLISH_QUOTAS: readonly QuotaScope[] = [
  "public.publish.guest.day",
  "public.publish.ip.day",
  "public.publish.global.day",
];

export interface StudioPublicRunDependencies {
  ctx: RunContext;
  input: StudioPublicInput;
  deps: StudioPublicMissionDeps | undefined;
  existingArtifacts?: readonly ExistingArtifact[];
  priorEvents?: readonly RunEvent[];
  run?: Omit<PlannedRunOptions, "plannerPrompt">;
}

type Outcome = "completed" | "failed" | "yielded";

export function publicApprovalId(outputHash: string): string {
  return `pub_${outputHash.slice(0, 24)}`;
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

export function publicApprovalSummary(input: {
  origin: string;
  pages: number;
  files: number;
  bytes: number;
  outputHash: string;
  specHash: string;
}): string {
  return [
    `Publish ${String(input.pages)} page${input.pages === 1 ? "" : "s"} (${String(input.files)} files, ${kilobytes(input.bytes)}) on ${input.origin} for ${String(PUBLIC_LINK_LIMITS.guestHours)} hours, under the banner "${STUDIO_PUBLIC_COPY.banner}"`,
    `Output ${input.outputHash.slice(0, 12)}, spec ${input.specHash.slice(0, 12)}.`,
  ].join(". ");
}

function isKnownAddress(address: string): boolean {
  return address !== "unknown" && /^[0-9a-f.:/]{3,64}$/.test(address);
}

export async function runStudioPublic(deps: StudioPublicRunDependencies): Promise<Outcome> {
  const { ctx, input } = deps;
  const runId = ctx.runId;
  const prior = deps.priorEvents ?? [];
  const emit = (event: RunEventDraft) => ctx.emitter.emit(event);
  const fail = async (error: { code: string; message: string }): Promise<Outcome> => {
    await emit({ runId, type: "run.failed", payload: { error: { ...error } } });
    return "failed";
  };
  const step = {
    start: (stepId: string) => emit({ runId, type: "step.started", stepId, payload: {} }),
    done: (
      stepId: string,
      summary: string,
      outcome: "succeeded" | "failed",
      artifactIds: string[] = [],
    ) =>
      emit({
        runId,
        type: "step.completed",
        stepId,
        payload: { outcome, summary, artifactIds },
      }),
  };
  const record = async (stepId: string, result: PublicLinkResult, title: string) => {
    const artifactId = `${runId}_public_link`;
    await emit({
      runId,
      type: "artifact.created",
      stepId,
      payload: {
        artifactId,
        kind: STUDIO_ARTIFACT_KINDS.publicLink,
        title,
        version: 1,
        content: PublicLinkResultSchema.parse(result),
      },
    });
    return artifactId;
  };

  const mission = deps.deps;
  if (mission === undefined) return fail(STUDIO_PUBLIC_NOT_AVAILABLE);
  if (!mission.origin.enabled) return fail(STUDIO_PUBLIC_FAILURES.originUnset);
  const origin = mission.origin.origin;
  const ids = STUDIO_PUBLIC_STEP_IDS;

  if (lastOf(prior, "plan.proposed") === undefined) {
    await emit({
      runId,
      type: "plan.proposed",
      payload: { version: 1, steps: studioPublicPlan(), source: "default" },
    });
    await emit({
      runId,
      type: "plan.approved",
      payload: {
        version: 1,
        approvedBy: STUDIO_PUBLIC_SYSTEM_ACTOR,
        reason: "A fixed chain in code",
      },
    });
  }

  const published = lastOf(prior, "studio.public.published");
  if (published !== undefined) {
    await emit({
      runId,
      type: "run.completed",
      payload: { summary: `Public link ${origin}/p/${published.payload.slug} is live.` },
    });
    return "completed";
  }

  let scan: PublicScanResult | undefined = lastOf(prior, "studio.public.scanned")?.payload;
  let shape = { pages: 1, files: 1, bytes: 1 };
  if (scan === undefined) {
    await step.start(ids.scan);
    const version = await mission.studio.getVersion(input.projectId, input.versionId);
    if (version === null) {
      await step.done(ids.scan, "Not a kit version of this project", "failed");
      return fail(STUDIO_PUBLIC_FAILURES.kitOnly);
    }
    const datasets = await loadDatasetTables(version.spec, (sha256) =>
      mission.studio.getBlob(input.projectId, sha256),
    );
    if (datasets.missing.length > 0) {
      await step.done(ids.scan, "A dataset is missing", "failed");
      return fail(STUDIO_PUBLIC_FAILURES.datasets);
    }
    const compiled = mission.compiler.compile(version.spec, "preview", {
      datasets: datasets.tables,
    });
    if (!compiled.ok) {
      await step.done(ids.scan, "The version did not compile", "failed");
      return fail(STUDIO_PUBLIC_FAILURES.compile);
    }
    const { files, manifest } = compiled;
    const sameKit = manifest.kitVersion === version.kitVersion;
    if (
      manifest.specHash !== version.specHash ||
      (sameKit && manifest.outputHash !== version.outputHash)
    ) {
      await step.done(ids.scan, "The rebuilt bytes differ from the stored version", "failed");
      return fail(STUDIO_PUBLIC_FAILURES.integrity);
    }
    const report = mission.checker.check({
      spec: version.spec,
      files,
      manifest,
      datasets: datasets.tables,
      round: 0,
    });
    const verdict = mission.gate.evaluate({ spec: version.spec, files, manifest, report });
    const raw = mission.scanner.scan({ spec: version.spec, files, manifest, verdict });
    const parsed = PublicScanResultSchema.parse(raw);
    scan = {
      ...parsed,
      specHash: manifest.specHash,
      outputHash: manifest.outputHash,
      kitVersion: manifest.kitVersion,
      verdict:
        parsed.outputHash === manifest.outputHash && parsed.specHash === manifest.specHash
          ? publicScanVerdict(parsed.findings)
          : "blocked",
    };
    shape = { pages: manifest.pages.length, files: files.length, bytes: manifest.totalBytes };
    await emit({ runId, type: "studio.public.scanned", stepId: ids.scan, payload: scan });
    if (scan.verdict !== "publish") {
      const artifactId = await record(
        ids.scan,
        { link: null, url: null, scan },
        scan.verdict === "blocked"
          ? "Public link blocked by the safety scan"
          : "Kept private by the safety scan",
      );
      await step.done(
        ids.scan,
        `${String(scan.findings.length)} finding${scan.findings.length === 1 ? "" : "s"}: ${scan.verdict}`,
        "failed",
        [artifactId],
      );
      return fail(
        scan.verdict === "blocked"
          ? STUDIO_PUBLIC_FAILURES.blocked
          : STUDIO_PUBLIC_FAILURES.privateOnly,
      );
    }
    await step.done(ids.scan, "The safety scan passed", "succeeded");
  } else if (scan.verdict !== "publish") {
    return fail(
      scan.verdict === "blocked"
        ? STUDIO_PUBLIC_FAILURES.blocked
        : STUDIO_PUBLIC_FAILURES.privateOnly,
    );
  }

  const approvalId = publicApprovalId(scan.outputHash);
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
      const decision = evaluate(ctx.policies, {
        workspaceId: ctx.workspaceId,
        runId,
        stepId: ids.approve,
        actor: STUDIO_PUBLIC_SYSTEM_ACTOR,
        tool: STUDIO_PUBLIC_PUBLISH_TOOL,
        capability: CAPABILITIES.sitePublish,
        grantedCapabilities: [CAPABILITIES.sitePublish, CAPABILITIES.artifactWrite],
        argsSummary: `public link for ${input.projectId} on ${origin}`,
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
          tool: STUDIO_PUBLIC_PUBLISH_TOOL,
          decision: decision.decision,
          policyId: decision.policyId,
          reason: decision.reason.slice(0, 500),
        },
      });
      if (decision.decision === "deny") {
        await step.done(ids.approve, "Denied by policy", "failed");
        return fail(STUDIO_PUBLIC_FAILURES.policy);
      }
      if (mission.approvals === undefined) {
        await step.done(ids.approve, "No approver for this run", "failed");
        return fail(STUDIO_PUBLIC_FAILURES.noApprover);
      }
      await emit({
        runId,
        type: "approval.requested",
        stepId: ids.approve,
        payload: {
          approvalId,
          policyId: STUDIO_PUBLIC_POLICY_ID,
          reason: STUDIO_PUBLIC_COPY.consent,
          summary: publicApprovalSummary({
            origin,
            ...shape,
            outputHash: scan.outputHash,
            specHash: scan.specHash,
          }),
        },
      });
      requestedAt = ctx.now().getTime();
      await mission.approvals.open({
        approvalId,
        stepId: ids.approve,
        projectId: input.projectId,
        versionId: input.versionId,
        specHash: scan.specHash,
        outputHash: scan.outputHash,
        kitVersion: scan.kitVersion,
        origin,
        banner: STUDIO_PUBLIC_COPY.banner,
        hours: PUBLIC_LINK_LIMITS.guestHours,
        ...shape,
      });
    }
    const decided: PublicApprovalDecision | null =
      mission.approvals === undefined ? null : await mission.approvals.decision(approvalId);
    if (decided === null) {
      if (ctx.now().getTime() - requestedAt < STUDIO_PUBLIC_APPROVAL_TTL_MS) return "yielded";
      await emit({
        runId,
        type: "approval.resolved",
        stepId: ids.approve,
        payload: {
          approvalId,
          resolution: "rejected",
          resolvedBy: STUDIO_PUBLIC_SYSTEM_ACTOR,
          note: STUDIO_PUBLIC_FAILURES.approvalExpired.message,
        },
      });
      await step.done(ids.approve, "The approval request expired", "failed");
      return fail(STUDIO_PUBLIC_FAILURES.approvalExpired);
    }
    if (
      decided.decision === "approved" &&
      decided.decidedBy.type !== "guest" &&
      decided.decidedBy.type !== "member"
    ) {
      await emit({
        runId,
        type: "approval.resolved",
        stepId: ids.approve,
        payload: {
          approvalId,
          resolution: "rejected",
          resolvedBy: STUDIO_PUBLIC_SYSTEM_ACTOR,
          note: STUDIO_PUBLIC_FAILURES.notHuman.message,
        },
      });
      await step.done(ids.approve, "Approved by something other than a person", "failed");
      return fail(STUDIO_PUBLIC_FAILURES.notHuman);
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
        payload: { summary: "Not published: you decided not to publish this page." },
      });
      return "completed";
    }
    await step.done(ids.approve, "Approved by the author", "succeeded");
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
        payload: { summary: "Not published: you decided not to publish this page." },
      });
      return "completed";
    }
  }

  if (!isKnownAddress(mission.address)) return "yielded";
  await step.start(ids.publish);
  const takes = PUBLISH_QUOTAS.map((scope) => ({
    scope,
    subject:
      scope === "public.publish.guest.day"
        ? mission.guestSubject
        : scope === "public.publish.ip.day"
          ? mission.address
          : "global",
    limit: STUDIO_QUOTAS[scope].limit,
    windowSeconds: STUDIO_QUOTAS[scope].windowSeconds,
  }));
  const allowance = await mission.quotas.takeAll(takes);
  if (!allowance.allowed) {
    await step.done(
      ids.publish,
      `Quota ${allowance.refused?.scope ?? "public.publish"} reached`,
      "failed",
    );
    return fail(STUDIO_PUBLIC_FAILURES.quota);
  }
  const slug = PublicationSlugSchema.parse(mission.newSlug());
  const stored = await mission.links.publish({
    projectId: input.projectId,
    versionId: input.versionId,
    runId,
    specHash: scan.specHash,
    outputHash: scan.outputHash,
    kitVersion: scan.kitVersion,
    slug,
    scan,
    guestSubject: mission.guestSubject,
    address: mission.address,
  });
  if (!stored.ok) {
    await step.done(ids.publish, `Refused: ${stored.refusal}`, "failed");
    return fail(REFUSAL_COPY[stored.refusal]);
  }
  const link = stored.value;
  await emit({
    runId,
    type: "studio.public.published",
    stepId: ids.publish,
    payload: {
      linkId: link.id,
      slug: link.slug,
      projectId: link.projectId,
      versionId: link.versionId,
      specHash: link.specHash,
      outputHash: link.outputHash,
      expiresAt: link.expiresAt,
    },
  });
  const url = `${origin}/p/${link.slug}`;
  const artifactId = await record(ids.publish, { link, url, scan }, "Public link");
  await step.done(ids.publish, `Live at ${url} until ${link.expiresAt}`, "succeeded", [artifactId]);
  await emit({
    runId,
    type: "run.completed",
    payload: {
      summary: `Public link ${url} is live for ${String(PUBLIC_LINK_LIMITS.guestHours)} hours.`,
    },
  });
  return "completed";
}
