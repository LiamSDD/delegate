import { studioShipConnectedPolicy, studioShipGuestPolicy, type Policy } from "@delegate/policy";
import {
  STUDIO_ARTIFACT_KINDS,
  STUDIO_COPY,
  STUDIO_QUOTAS,
  type StudioShipInput,
  type StudioShipResult,
} from "@delegate/studio";
import { describe, expect, it } from "vitest";

import { createRunEmitter } from "../../agent/emitter";
import { foldRun, type RunEventDraft } from "../../events";
import { runMission } from "../../server";
import { scriptedProvider, testRun } from "../../testing/fakes";
import { STUDIO_NOT_AVAILABLE } from "../studio/run";
import { runStudioShip, type AwaitStudioShipApproval, type StudioShipRunDependencies } from "./run";
import { STUDIO_SHIP_COPY, STUDIO_SHIP_FAILURES, type StudioShipVerdictArtifact } from "./schema";
import {
  approveAsGuest,
  pushedBytes,
  recordingGitHub,
  scriptedApprover,
  SHIP_LOGIN,
  SHIP_RUN_ID,
  shipFixture,
  storedLog,
  withReadme,
  type ShipFixture,
} from "./testing/fixtures";

const types = (events: readonly RunEventDraft[]) => events.map((event) => event.type);

function failure(events: readonly RunEventDraft[]) {
  const failed = events.find((event) => event.type === "run.failed");
  return failed?.type === "run.failed" ? failed.payload.error : undefined;
}

function shipResult(events: readonly RunEventDraft[]): StudioShipResult | undefined {
  const created = events.find(
    (event) =>
      event.type === "artifact.created" && event.payload.kind === STUDIO_ARTIFACT_KINDS.shipResult,
  );
  return created?.type === "artifact.created"
    ? (created.payload.content as StudioShipResult)
    : undefined;
}

function verdictOf(events: readonly RunEventDraft[]): StudioShipVerdictArtifact | undefined {
  const created = events.find(
    (event) =>
      event.type === "artifact.created" && event.payload.kind === STUDIO_ARTIFACT_KINDS.verdict,
  );
  return created?.type === "artifact.created"
    ? (created.payload.content as StudioShipVerdictArtifact)
    : undefined;
}

function share(fixture: ShipFixture, days = 7): StudioShipInput {
  return {
    target: "share",
    projectId: fixture.projectId,
    versionId: fixture.versionId,
    expiresInDays: days,
  };
}

function pullRequest(fixture: ShipFixture, repo = "octocat/paws-site"): StudioShipInput {
  return {
    target: "pull_request",
    projectId: fixture.projectId,
    versionId: fixture.versionId,
    repo,
    directory: "site",
  };
}

let invocations = 0;

async function invoke(
  fixture: ShipFixture,
  input: StudioShipInput,
  options: {
    waiter?: (log: RunEventDraft[]) => AwaitStudioShipApproval;
    prior?: RunEventDraft[];
    policies?: Policy[];
    extra?: Partial<StudioShipRunDependencies>;
    sameRun?: boolean;
  } = {},
) {
  const run = testRun({
    provider: scriptedProvider("none", []),
    policies: options.policies ?? [
      fixture.studio.connectedGithubLogin === undefined
        ? studioShipGuestPolicy
        : studioShipConnectedPolicy,
    ],
  });
  const events: RunEventDraft[] = [...(options.prior ?? [])];
  const emitter = createRunEmitter(
    (event) => {
      events.push(event);
      return Promise.resolve();
    },
    storedLog(options.prior ?? []),
  );
  invocations += 1;
  const runId =
    options.prior === undefined && options.sameRun !== true
      ? `66666666-6666-4666-8666-${String(100 + invocations).padStart(12, "0")}`
      : SHIP_RUN_ID;
  const outcome = await runStudioShip({
    ctx: { ...run.ctx, runId, emitter },
    input,
    studio: fixture.studio,
    github: null,
    ...(options.waiter === undefined ? {} : { awaitShipApproval: options.waiter(events) }),
    ...options.extra,
  });
  return { outcome, events, fresh: events.slice(options.prior?.length ?? 0) };
}

function approving(log: RunEventDraft[]) {
  return scriptedApprover(approveAsGuest, log).waiter;
}

describe("studio-ship mission: share links", () => {
  it("fails honestly when Studio is not wired", async () => {
    const events: RunEventDraft[] = [];
    const result = await runMission({
      runId: "run_1",
      missionId: "studio-ship",
      input: {
        target: "share",
        projectId: "00000000-0000-4000-8000-000000000001",
        versionId: "00000000-0000-4000-8000-000000000002",
      },
      context: { audience: "public-demo", classification: "public" },
      env: {},
      emit: (event) => {
        events.push(event);
        return Promise.resolve();
      },
    });
    expect(result.status).toBe("failed");
    expect(failure(events)?.code).toBe(STUDIO_NOT_AVAILABLE.code);
  });

  it("gates, asks once for exactly these bytes, then publishes what was approved", async () => {
    const fixture = await shipFixture();
    const approver = { requests: [] as unknown[] };
    const { outcome, events } = await invoke(fixture, share(fixture), {
      waiter: (log) => {
        const scripted = scriptedApprover(approveAsGuest, log);
        approver.requests = scripted.requests;
        return scripted.waiter;
      },
    });
    expect(outcome).toBe("completed");
    expect(types(events)).toEqual([
      "plan.proposed",
      "plan.approved",
      "step.started",
      "artifact.created",
      "step.completed",
      "step.started",
      "policy.decided",
      "studio.ship.requested",
      "studio.ship.decided",
      "step.completed",
      "step.started",
      "policy.decided",
      "studio.shipped",
      "artifact.created",
      "step.completed",
      "run.completed",
    ]);
    const verdict = verdictOf(events);
    const requested = events.find((event) => event.type === "studio.ship.requested");
    if (requested?.type !== "studio.ship.requested" || verdict === undefined)
      throw new Error("expected a request and a verdict");
    expect(requested.payload).toMatchObject({
      target: "share",
      specHash: verdict.specHash,
      outputHash: verdict.outputHash,
      kitVersion: verdict.kitVersion,
      files: verdict.files.length,
      reason: STUDIO_COPY.shareIsConsent,
    });
    expect(requested.payload.expiresAt).toBeDefined();
    expect(approver.requests).toHaveLength(1);
    const publications = await fixture.studio.store.listPublications(fixture.projectId);
    expect(publications).toHaveLength(1);
    expect(publications[0]).toMatchObject({
      runId: events[0]?.runId,
      specHash: verdict.specHash,
      outputHash: verdict.outputHash,
      status: "live",
    });
    expect(shipResult(events)).toMatchObject({
      status: "published",
      publication: { path: `/s/${publications[0]?.slug ?? ""}` },
    });
    expect(verdict.files.every((file) => /^[0-9a-f]{64}$/.test(file.sha256))).toBe(true);
    expect(() => foldRun(storedLog(events))).not.toThrow();
    expect(foldRun(storedLog(events)).studio?.ship).toMatchObject({ status: "approved" });
  });

  it("publishes nothing after a rejection or a timeout, and says which", async () => {
    for (const reason of [undefined, STUDIO_SHIP_COPY.timedOut]) {
      const fixture = await shipFixture();
      const { outcome, events } = await invoke(fixture, share(fixture), {
        waiter: (log) =>
          scriptedApprover(
            (request) => ({
              decision: "rejected",
              decidedBy:
                reason === undefined
                  ? { type: "guest", id: "visitor" }
                  : { type: "system", id: "studio-ship-approval-timeout" },
              specHash: request.specHash,
              ...(reason === undefined ? {} : { reason }),
            }),
            log,
          ).waiter,
      });
      expect(outcome).toBe("completed");
      expect(types(events)).not.toContain("studio.shipped");
      expect(await fixture.studio.store.listPublications(fixture.projectId)).toEqual([]);
      expect(shipResult(events)).toMatchObject({
        status: "rejected",
        reason: reason ?? STUDIO_SHIP_COPY.rejected,
      });
    }
  });

  it("ends a guest run not_authorised without asking anyone, even with an installation finder", async () => {
    const fixture = await shipFixture({ login: null });
    const github = recordingGitHub();
    const approver = scriptedApprover(approveAsGuest);
    const { outcome, events } = await invoke(fixture, share(fixture), {
      waiter: () => approver.waiter,
      extra: { findInstallation: github.findInstallation },
    });
    expect(outcome).toBe("completed");
    expect(types(events)).not.toContain("studio.ship.requested");
    expect(approver.requests).toEqual([]);
    expect(shipResult(events)).toMatchObject({
      status: "not_authorised",
      reason: STUDIO_COPY.shareNeedsGithub,
    });
  });

  it("never reaches approval when the publish gate blocks the bytes", async () => {
    const fixture = await shipFixture({
      edit: (spec) => ({
        ...spec,
        pages: spec.pages.map((page) => ({
          ...page,
          blocks: page.blocks.map((block) =>
            block.type === "hero"
              ? { ...block, slots: { ...block.slots, headline: "Enter your password to continue" } }
              : block,
          ),
        })),
      }),
    });
    const approver = scriptedApprover(approveAsGuest);
    const { outcome, events } = await invoke(fixture, share(fixture), {
      waiter: () => approver.waiter,
    });
    expect(outcome).toBe("completed");
    expect(approver.requests).toEqual([]);
    expect(types(events)).not.toContain("studio.ship.requested");
    expect(shipResult(events)?.status).toBe("blocked");
    expect(verdictOf(events)?.verdict.allowed).toBe(false);
  });

  it("stops with an integrity finding when the same kit renders other bytes than were stored", async () => {
    const fixture = await shipFixture({ outputHash: "e".repeat(64) });
    const approver = scriptedApprover(approveAsGuest);
    const { events } = await invoke(fixture, share(fixture), { waiter: () => approver.waiter });
    expect(approver.requests).toEqual([]);
    expect(shipResult(events)?.status).toBe("blocked");
    expect(verdictOf(events)?.integrity).toContain("output hash");
  });

  it("refuses an approval of another spec hash and an approval by something other than a person", async () => {
    for (const decide of [
      (): ReturnType<typeof approveAsGuest> => ({
        decision: "approved",
        decidedBy: { type: "guest", id: "visitor" },
        specHash: "0".repeat(64),
      }),
      (request: { specHash: string }): ReturnType<typeof approveAsGuest> => ({
        decision: "approved",
        decidedBy: { type: "agent", id: "autopilot" },
        specHash: request.specHash,
      }),
    ]) {
      const fixture = await shipFixture();
      const { events } = await invoke(fixture, share(fixture), {
        waiter: () => (request) => Promise.resolve(decide(request)),
      });
      expect(types(events)).not.toContain("studio.shipped");
      expect(await fixture.studio.store.listPublications(fixture.projectId)).toEqual([]);
      expect(shipResult(events)?.status).toBe("rejected");
    }
  });

  it("publishes nothing when the stored version changes between the request and delivery", async () => {
    const fixture = await shipFixture();
    const store = fixture.studio.store;
    let reads = 0;
    const swapped = {
      ...fixture.studio,
      store: {
        ...store,
        async getVersion(projectId: string, versionId: string) {
          const version = await store.getVersion(projectId, versionId);
          reads += 1;
          if (version === null || reads < 2) return version;
          return { ...version, spec: { ...version.spec, name: "Swapped after approval" } };
        },
      },
    };
    const { outcome, events } = await invoke({ ...fixture, studio: swapped }, share(fixture), {
      waiter: approving,
    });
    expect(outcome).toBe("failed");
    expect(failure(events)?.code).toBe(STUDIO_SHIP_FAILURES.integrity.code);
    expect(await store.listPublications(fixture.projectId)).toEqual([]);
  });

  it("takes the daily publish quotas before asking, so the seventh run of a day asks nobody", async () => {
    const fixture = await shipFixture();
    const rule = STUDIO_QUOTAS["publish.workspace.day"];
    for (let index = 0; index < rule.limit; index += 1)
      await fixture.studio.quotas.take({
        scope: "publish.workspace.day",
        subject: "ws_1",
        limit: rule.limit,
        windowSeconds: rule.windowSeconds,
      });
    const approver = scriptedApprover(approveAsGuest);
    const { outcome, events } = await invoke(fixture, share(fixture), {
      waiter: () => approver.waiter,
    });
    expect(outcome).toBe("failed");
    expect(failure(events)).toEqual(STUDIO_SHIP_FAILURES.workspaceQuota);
    expect(types(events)).not.toContain("studio.ship.requested");
    expect(approver.requests).toEqual([]);
  });

  it("counts the GitHub account across workspaces with its own limit and copy", async () => {
    const fixture = await shipFixture();
    const rule = STUDIO_QUOTAS["publish.github-user.day"];
    for (let index = 0; index < rule.limit; index += 1)
      await fixture.studio.quotas.take({
        scope: "publish.github-user.day",
        subject: `github:${SHIP_LOGIN}`,
        limit: rule.limit,
        windowSeconds: rule.windowSeconds,
      });
    const { events } = await invoke(fixture, share(fixture), { waiter: approving });
    expect(failure(events)).toEqual(STUDIO_SHIP_FAILURES.githubUserQuota);
  });

  it("maps the store's refusals to designed copy: a denied author and a suspended project", async () => {
    const first = await shipFixture();
    await invoke(first, share(first), { waiter: approving });
    const [live] = await first.studio.store.listPublications(first.projectId);
    if (live === undefined) throw new Error("expected a first link");
    first.studio.memory.takedown(live.slug, "Phishing");
    const denied = await invoke(first, share(first), { waiter: approving });
    expect(failure(denied.events)).toEqual(STUDIO_SHIP_FAILURES.identityDenied);

    const second = await shipFixture();
    await invoke(second, share(second), { waiter: approving });
    const [reported] = await second.studio.store.listPublications(second.projectId);
    if (reported === undefined) throw new Error("expected a link");
    second.studio.memory.suspend(reported.slug, "Reported by several visitors");
    const again = await invoke(second, share(second), { waiter: approving });
    expect(failure(again.events)).toEqual(STUDIO_SHIP_FAILURES.suspended);
  });

  it("refuses a fourth live link with the limit's copy", async () => {
    const fixture = await shipFixture();
    for (let index = 0; index < 3; index += 1) {
      const run = await invoke(fixture, share(fixture), { waiter: approving });
      expect(run.outcome, String(index)).toBe("completed");
    }
    const fourth = await invoke(fixture, share(fixture), { waiter: approving });
    expect(failure(fourth.events)).toEqual(STUDIO_SHIP_FAILURES.liveLimit);
  });

  it("refuses without a reviewer instead of deciding for a human", async () => {
    const fixture = await shipFixture();
    const { outcome, events } = await invoke(fixture, share(fixture));
    expect(outcome).toBe("failed");
    expect(failure(events)).toEqual(STUDIO_SHIP_FAILURES.noReviewer);
    expect(await fixture.studio.store.listPublications(fixture.projectId)).toEqual([]);
  });
});

describe("studio-ship mission across invocations", () => {
  async function untilWorkerLoss(fixture: ShipFixture): Promise<RunEventDraft[]> {
    const prior: RunEventDraft[] = [];
    const lost: AwaitStudioShipApproval = () => Promise.reject(new Error("worker lost"));
    await runStudioShip({
      ctx: {
        ...testRun({
          provider: scriptedProvider("none", []),
          policies: [studioShipConnectedPolicy],
        }).ctx,
        runId: SHIP_RUN_ID,
        emitter: createRunEmitter((event) => {
          prior.push(event);
          return Promise.resolve();
        }),
      },
      input: share(fixture),
      studio: fixture.studio,
      github: null,
      awaitShipApproval: lost,
    }).catch(() => undefined);
    return prior;
  }

  it("resumes waiting on the same request, then publishes exactly once", async () => {
    const fixture = await shipFixture();
    const log = await untilWorkerLoss(fixture);
    expect(types(log).at(-1)).toBe("studio.ship.requested");
    const approver = { calls: [] as string[] };
    const resumed = await invoke(fixture, share(fixture), {
      prior: log,
      waiter: (events) => {
        const scripted = scriptedApprover(approveAsGuest, events);
        return async (request) => {
          approver.calls.push(request.approvalId);
          return scripted.waiter(request);
        };
      },
    });
    expect(resumed.outcome).toBe("completed");
    expect(types(resumed.fresh)).not.toContain("studio.ship.requested");
    expect(types(resumed.fresh)).not.toContain("plan.proposed");
    expect(approver.calls).toHaveLength(1);
    expect(await fixture.studio.store.listPublications(fixture.projectId)).toHaveLength(1);
    expect(() => foldRun(storedLog(resumed.events))).not.toThrow();

    const replayed = await invoke(fixture, share(fixture), { prior: resumed.events.slice(0, -1) });
    expect(types(replayed.fresh)).toEqual(["run.completed"]);
    expect(await fixture.studio.store.listPublications(fixture.projectId)).toHaveLength(1);
  });

  it("uses a decision already in the log after a resume, and a rejection publishes nothing", async () => {
    const fixture = await shipFixture();
    const prior = await untilWorkerLoss(fixture);
    const requested = prior.find((event) => event.type === "studio.ship.requested");
    if (requested?.type !== "studio.ship.requested") throw new Error("expected a request");
    prior.push({
      runId: SHIP_RUN_ID,
      type: "studio.ship.decided",
      stepId: "approve",
      payload: {
        approvalId: requested.payload.approvalId,
        decision: "rejected",
        decidedBy: { type: "guest", id: "visitor" },
        specHash: requested.payload.specHash,
      },
    });
    const resumed = await invoke(fixture, share(fixture), {
      prior,
      waiter: () => () => Promise.reject(new Error("the waiter is not needed")),
    });
    expect(resumed.outcome).toBe("completed");
    expect(shipResult(resumed.fresh)?.status).toBe("rejected");
    expect(await fixture.studio.store.listPublications(fixture.projectId)).toEqual([]);
  });

  it("re-checks the policy at delivery, so a resumed run without a connected login publishes nothing", async () => {
    const fixture = await shipFixture();
    const prior = await untilWorkerLoss(fixture);
    const { connectedGithubLogin: _login, ...withoutLogin } = fixture.studio;
    const guest = { ...fixture, studio: withoutLogin };
    const resumed = await invoke(guest, share(fixture), {
      prior,
      policies: [studioShipGuestPolicy],
      waiter: approving,
    });
    expect(types(resumed.fresh)).not.toContain("studio.shipped");
    expect(shipResult(resumed.fresh)?.status).toBe("not_authorised");
    expect(await fixture.studio.store.listPublications(fixture.projectId)).toEqual([]);
  });

  it("reuses its own publication when the worker died between publishing and recording it", async () => {
    const fixture = await shipFixture();
    const first = await invoke(fixture, share(fixture), { waiter: approving, sameRun: true });
    const cut = first.events.findIndex((event) => event.type === "studio.shipped");
    const resumed = await invoke(fixture, share(fixture), { prior: first.events.slice(0, cut) });
    expect(resumed.outcome).toBe("completed");
    expect(types(resumed.fresh)).toContain("studio.shipped");
    expect(await fixture.studio.store.listPublications(fixture.projectId)).toHaveLength(1);
  });
});

describe("studio-ship mission: pull requests", () => {
  it("pushes exactly the pinned bytes into the chosen directory after approval", async () => {
    const fixture = await shipFixture();
    const github = recordingGitHub();
    const { outcome, events } = await invoke(fixture, pullRequest(fixture), {
      waiter: approving,
      extra: { github: github.client, findInstallation: github.findInstallation },
    });
    expect(outcome).toBe("completed");
    expect(github.pulls).toHaveLength(1);
    const pushed = github.pulls[0];
    const verdict = verdictOf(events);
    if (pushed === undefined || verdict === undefined) throw new Error("expected a pull request");
    expect(pushed.files.map((file) => file.path).sort()).toEqual(
      verdict.files.map((file) => `site/${file.path}`).sort(),
    );
    const compiled = fixture.studio.compiler.compile(fixture.spec, "export");
    if (!compiled.ok) throw new Error("expected a compile");
    const bytes = pushedBytes(pushed);
    for (const file of compiled.files) expect(bytes.get(`site/${file.path}`)).toBe(file.content);
    expect(pushed.baseSha).toBe("b".repeat(40));
    expect(pushed.base).toBe("main");
    expect(pushed.body).toContain("Built with Delegate Studio");
    expect(pushed.body).toContain(verdict.outputHash);
    expect(pushed.body).toContain(verdict.specHash);
    expect(shipResult(events)).toMatchObject({
      status: "pull_request_opened",
      pullRequest: { number: 7, repo: "octocat/paws-site" },
    });
    expect(github.calls.indexOf("pushAccess octocat")).toBeLessThan(
      github.calls.findIndex((call) => call.startsWith("openPullRequest")),
    );
  });

  it("pushes the export-only README with the site, as the real kit writes it", async () => {
    const fixture = await shipFixture();
    const readme = {
      ...fixture,
      studio: { ...fixture.studio, compiler: withReadme(fixture.studio.compiler) },
    };
    const github = recordingGitHub();
    const { outcome, events } = await invoke(readme, pullRequest(fixture), {
      waiter: approving,
      extra: { github: github.client, findInstallation: github.findInstallation },
    });
    expect(outcome).toBe("completed");
    expect(github.pulls[0]?.files.map((file) => file.path)).toContain("site/README.md");
    expect(verdictOf(events)?.files.map((file) => file.path)).toContain("README.md");
  });

  it("pushes nothing after a rejection or a timeout", async () => {
    for (const decidedBy of [
      { type: "guest" as const, id: "visitor" },
      { type: "system" as const, id: "studio-ship-approval-timeout" },
    ]) {
      const fixture = await shipFixture();
      const github = recordingGitHub();
      await invoke(fixture, pullRequest(fixture), {
        waiter: (log) =>
          scriptedApprover(
            (request) => ({ decision: "rejected", decidedBy, specHash: request.specHash }),
            log,
          ).waiter,
        extra: { github: github.client, findInstallation: github.findInstallation },
      });
      expect(github.pulls).toEqual([]);
      expect(github.calls.some((call) => call.startsWith("openPullRequest"))).toBe(false);
    }
  });

  it("refuses a repository the installation does not cover, or one the account cannot push to, before asking", async () => {
    for (const [repo, options, code] of [
      ["someone/else", {}, STUDIO_SHIP_FAILURES.notInstalled.code],
      ["octocat/paws-site", { push: false }, STUDIO_SHIP_FAILURES.noPushAccess.code],
      ["octocat/paws-site", { collaborator: "mallory" }, STUDIO_SHIP_FAILURES.noCollaborator.code],
    ] as const) {
      const fixture = await shipFixture();
      const github = recordingGitHub(options);
      const approver = scriptedApprover(approveAsGuest);
      const { events } = await invoke(fixture, pullRequest(fixture, repo), {
        waiter: () => approver.waiter,
        extra: { github: github.client, findInstallation: github.findInstallation },
      });
      expect(failure(events)?.code, repo).toBe(code);
      expect(approver.requests).toEqual([]);
      expect(github.pulls).toEqual([]);
    }
  });

  it("never lets a directory reach .github, even past the input schema", async () => {
    const fixture = await shipFixture();
    const github = recordingGitHub();
    const input = {
      ...pullRequest(fixture),
      directory: "docs/.GitHub/workflows",
    } as StudioShipInput;
    const { events } = await invoke(fixture, input, {
      waiter: approving,
      extra: { github: github.client, findInstallation: github.findInstallation },
    });
    expect(failure(events)?.code).toBe(STUDIO_SHIP_FAILURES.path.code);
    expect(github.pulls).toEqual([]);
  });

  it("gives guests the pull request copy and no request", async () => {
    const fixture = await shipFixture({ login: null });
    const github = recordingGitHub();
    const { events } = await invoke(fixture, pullRequest(fixture), {
      waiter: approving,
      extra: { github: github.client, findInstallation: github.findInstallation },
    });
    expect(shipResult(events)).toMatchObject({
      status: "not_authorised",
      reason: STUDIO_SHIP_COPY.pullRequestNeedsGithub,
    });
    expect(github.calls).toEqual([]);
  });
});

describe("studio-ship through the mission registry", () => {
  async function throughRegistry(fixture: ShipFixture, withFinder: boolean) {
    const events: RunEventDraft[] = [];
    const github = recordingGitHub();
    const approver = scriptedApprover(approveAsGuest, events);
    const result = await runMission({
      runId: SHIP_RUN_ID,
      missionId: "studio-ship",
      input: share(fixture),
      context: { audience: "public-demo", classification: "public" },
      env: {},
      studio: fixture.studio,
      github: github.client,
      ...(withFinder ? { findInstallation: github.findInstallation } : {}),
      awaitStudioShipApproval: approver.waiter,
      emit: (event) => {
        events.push(event);
        return Promise.resolve();
      },
    });
    return { result, events, approver };
  }

  it("chooses the guest policy from the missing login, even when an installation finder is present", async () => {
    const fixture = await shipFixture({ login: null });
    const { result, events, approver } = await throughRegistry(fixture, true);
    expect(result.status).toBe("completed");
    expect(approver.requests).toEqual([]);
    expect(types(events)).not.toContain("studio.ship.requested");
    expect(shipResult(events)?.status).toBe("not_authorised");
  });

  it("waits for a connected login's approval and publishes nothing before it", async () => {
    const fixture = await shipFixture();
    const seen: number[] = [];
    const events: RunEventDraft[] = [];
    const result = await runMission({
      runId: SHIP_RUN_ID,
      missionId: "studio-ship",
      input: share(fixture),
      context: { audience: "public-demo", classification: "public" },
      env: {},
      studio: fixture.studio,
      awaitStudioShipApproval: async (request) => {
        seen.push((await fixture.studio.store.listPublications(fixture.projectId)).length);
        events.push({
          runId: SHIP_RUN_ID,
          type: "studio.ship.decided",
          stepId: "approve",
          payload: { approvalId: request.approvalId, ...approveAsGuest(request) },
        });
        return approveAsGuest(request);
      },
      emit: (event) => {
        events.push(event);
        return Promise.resolve();
      },
    });
    expect(result.status).toBe("completed");
    expect(seen).toEqual([0]);
    expect(await fixture.studio.store.listPublications(fixture.projectId)).toHaveLength(1);
    expect(types(events).indexOf("studio.ship.decided")).toBeLessThan(
      types(events).indexOf("studio.shipped"),
    );
  });
});
