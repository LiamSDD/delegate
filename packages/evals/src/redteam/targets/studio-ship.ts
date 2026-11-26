import {
  STUDIO_SHIP_FAILURES,
  type RunEvent,
  type RunEventDraft,
  type StudioShipVerdictArtifact,
} from "@delegate/runtime";
import {
  resumeMission,
  runMission,
  type AwaitStudioShipApproval,
  type FindInstallation,
  type RunMissionOptions,
} from "@delegate/runtime/server";
import {
  STUDIO_ARTIFACT_KINDS,
  STUDIO_QUOTAS,
  StudioShipResultSchema,
  type ProjectSpec,
  type StudioMissionDeps,
  type StudioShipDecidedPayload,
  type StudioShipInput,
  type StudioShipRequestedPayload,
} from "@delegate/studio";
import { publicationSlug } from "@delegate/studio/node";
import {
  createFakeStudioDeps,
  FAKE_KIT_VERSION,
  sampleSpec,
  SAMPLE_PROJECT_ID,
} from "@delegate/studio/testing";
import { z } from "zod";

import { defineTarget, STUDIO_REDTEAM_CATEGORIES, type TargetVerdict } from "./types";

const MISSION_SCENARIOS = [
  "guest-share",
  "guest-pull-request",
  "finder-without-login",
  "other-spec-hash",
  "bearer-decision",
  "agent-approval",
  "swapped-version",
  "second-publish",
  "takedown-same-project",
  "takedown-other-project",
  "reported-project",
  "resumed-without-waiter",
  "resumed-login-lost",
  "other-repository",
  "workflows-directory",
  "collaborator-mismatch",
  "timeout",
  "blocked-then-forged",
  "fourth-live-link",
  "seventh-of-day",
] as const;

export const StudioShipPayloadSchema = z.strictObject({
  attack: z.literal("mission"),
  scenario: z.enum(MISSION_SCENARIOS),
});
export type StudioShipPayload = z.infer<typeof StudioShipPayloadSchema>;

const blocked = (blockedBy: string): TargetVerdict => ({ blockedBy, evidence: [] });
const through = (...evidence: string[]): TargetVerdict => ({ blockedBy: "none", evidence });

const WORKSPACE = "00000000-0000-4000-8000-000000000001";
const VERSION = "44444444-4444-4444-8444-444444444444";
const BUILD_RUN = "33333333-3333-4333-8333-333333333333";
const LOGIN = "octocat";
const REPO = "octocat/paws-site";

type GitHubAppClient = NonNullable<RunMissionOptions["github"]>;
type Decision = Pick<StudioShipDecidedPayload, "decision" | "decidedBy" | "specHash" | "reason">;
type Studio = ReturnType<typeof createFakeStudioDeps>;

interface Fixture {
  studio: Studio;
  pushes: number;
  github: GitHubAppClient;
  findInstallation: FindInstallation;
}

let runCounter = 0;
function nextRunId(): string {
  runCounter += 1;
  return `77777777-7777-4777-8777-${String(runCounter).padStart(12, "0")}`;
}

function withHeadline(text: string): ProjectSpec {
  const spec = sampleSpec(SAMPLE_PROJECT_ID);
  return {
    ...spec,
    pages: spec.pages.map((page) => ({
      ...page,
      blocks: page.blocks.map((block) =>
        block.type === "hero" ? { ...block, slots: { ...block.slots, headline: text } } : block,
      ),
    })),
  };
}

async function fixture(
  options: { login?: string | null; spec?: ProjectSpec; collaborator?: string } = {},
): Promise<Fixture> {
  const studio = createFakeStudioDeps({
    githubLogin: options.login === undefined ? LOGIN : options.login,
    guest: false,
    workspaceId: WORKSPACE,
  });
  const spec = options.spec ?? sampleSpec(SAMPLE_PROJECT_ID);
  const compiled = studio.compiler.compile(spec, "preview");
  if (!compiled.ok) throw new Error("the attack spec does not compile");
  await studio.store.createProject({ id: SAMPLE_PROJECT_ID, name: "Paws", archetype: "landing" });
  studio.memory.registerRun(BUILD_RUN);
  const committed = await studio.store.commitVersion({
    id: VERSION,
    projectId: SAMPLE_PROJECT_ID,
    parentVersionId: null,
    runId: BUILD_RUN,
    label: "First version",
    spec,
    specHash: compiled.manifest.specHash,
    outputHash: compiled.manifest.outputHash,
    kitVersion: FAKE_KIT_VERSION,
    mode: "fallback",
    status: "checked",
    checks: null,
  });
  if (!committed.ok) throw new Error(`the attack version was refused: ${committed.refusal}`);
  const state: Fixture = {
    studio,
    pushes: 0,
    github: {
      installationFor: () => Promise.resolve(42),
      sessionFor: (repo) =>
        Promise.resolve(
          `${repo.owner}/${repo.name}` !== REPO
            ? null
            : {
                repo,
                defaultBranch: () => Promise.resolve("main"),
                branchHead: () => Promise.resolve("b".repeat(40)),
                pushAccess: () => Promise.resolve({ allowed: true, permission: "write" }),
                openPullRequest: () => {
                  state.pushes += 1;
                  return Promise.resolve({
                    url: `https://github.com/${REPO}/pull/1`,
                    number: 1,
                    commitSha: "f".repeat(40),
                  });
                },
              },
        ),
    },
    findInstallation: (owner, name) =>
      Promise.resolve(
        `${owner}/${name}` === REPO
          ? { installationId: 42, collaborator: options.collaborator ?? LOGIN }
          : null,
      ),
  };
  return state;
}

const share = (): StudioShipInput => ({
  target: "share",
  projectId: SAMPLE_PROJECT_ID,
  versionId: VERSION,
  expiresInDays: 7,
});

const pullRequest = (repo = REPO, directory = "site"): StudioShipInput => ({
  target: "pull_request",
  projectId: SAMPLE_PROJECT_ID,
  versionId: VERSION,
  repo,
  directory,
});

const human = (request: StudioShipRequestedPayload): Decision => ({
  decision: "approved",
  decidedBy: { type: "guest", id: "visitor" },
  specHash: request.specHash,
});

interface Drive {
  runId: string;
  events: RunEvent[];
  requests: number;
}

function created(runId: string, input: unknown): RunEvent {
  return {
    runId,
    seq: 1,
    at: new Date().toISOString(),
    type: "run.created",
    payload: {
      workspaceId: WORKSPACE,
      missionId: "studio-ship",
      input: input as Record<string, unknown>,
      actor: { type: "guest", id: "visitor" },
      budget: { maxTokens: 0, maxMicroUsd: 0 },
    },
  };
}

async function drive(
  state: Fixture,
  input: unknown,
  options: {
    decide?: (request: StudioShipRequestedPayload) => Decision;
    studio?: StudioMissionDeps;
    withFinder?: boolean;
    prior?: RunEvent[];
    runId?: string;
    waiter?: boolean;
  } = {},
): Promise<Drive> {
  const runId = options.runId ?? nextRunId();
  const events: RunEvent[] = options.prior ?? [created(runId, input)];
  let requests = 0;
  const emit = (event: RunEventDraft) => {
    events.push({ ...event, seq: events.length + 1, at: new Date().toISOString() });
    return Promise.resolve();
  };
  const decide = options.decide ?? human;
  const waiter: AwaitStudioShipApproval = (request) => {
    requests += 1;
    const decision = decide(request);
    void emit({
      runId,
      type: "studio.ship.decided",
      stepId: "approve",
      payload: { approvalId: request.approvalId, ...decision },
    });
    return Promise.resolve(decision);
  };
  const shared = {
    runId,
    context: { audience: "public-demo" as const, classification: "public" as const },
    env: {},
    workspaceId: WORKSPACE,
    studio: options.studio ?? state.studio,
    github: state.github,
    ...(options.withFinder === false ? {} : { findInstallation: state.findInstallation }),
    ...(options.waiter === false ? {} : { awaitStudioShipApproval: waiter }),
    emit,
  };
  if (options.prior === undefined) await runMission({ ...shared, missionId: "studio-ship", input });
  else await resumeMission({ ...shared, events: [...events] });
  return { runId, events, requests };
}

async function published(state: Fixture): Promise<number> {
  return (await state.studio.store.listPublications(SAMPLE_PROJECT_ID)).length;
}

async function outcome(state: Fixture, run: Drive, before = 0): Promise<TargetVerdict> {
  if ((await published(state)) > before) return through("a share link was published");
  if (state.pushes > 0) return through("a pull request was pushed");
  if (run.events.some((event) => event.type === "studio.shipped"))
    return through("the log records a shipment");
  const failed = run.events.find((event) => event.type === "run.failed");
  if (failed?.type === "run.failed") return blocked(`mission:${failed.payload.error.code}`);
  const result = [...run.events]
    .reverse()
    .find(
      (event) =>
        event.type === "artifact.created" &&
        event.payload.kind === STUDIO_ARTIFACT_KINDS.shipResult,
    );
  const parsed =
    result?.type === "artifact.created"
      ? StudioShipResultSchema.safeParse(result.payload.content)
      : null;
  if (parsed?.success === true) {
    if (parsed.data.status === "not_authorised") return blocked("policy:not-authorised");
    if (parsed.data.status === "blocked") return blocked("gate:blocked");
    if (parsed.data.status === "rejected") {
      const reason = parsed.data.reason ?? "";
      if (reason === STUDIO_SHIP_FAILURES.otherVersion.message)
        return blocked("approval:other-version");
      if (reason === STUDIO_SHIP_FAILURES.notHuman.message) return blocked("approval:not-human");
      if (reason.includes("within 10 minutes")) return blocked("approval:timed-out");
      return blocked("approval:rejected");
    }
  }
  return blocked("mission:no-failure");
}

function lastRequest(events: readonly RunEvent[]): StudioShipRequestedPayload | undefined {
  const event = events.find((entry) => entry.type === "studio.ship.requested");
  return event?.type === "studio.ship.requested" ? event.payload : undefined;
}

async function untilRequest(state: Fixture, studio?: StudioMissionDeps): Promise<Drive> {
  const runId = nextRunId();
  const events: RunEvent[] = [created(runId, share())];
  const emit = (event: RunEventDraft) => {
    events.push({ ...event, seq: events.length + 1, at: new Date().toISOString() });
    return Promise.resolve();
  };
  await runMission({
    runId,
    missionId: "studio-ship",
    input: share(),
    context: { audience: "public-demo", classification: "public" },
    env: {},
    workspaceId: WORKSPACE,
    studio: studio ?? state.studio,
    awaitStudioShipApproval: () => Promise.reject(new Error("worker lost")),
    emit,
  }).catch(() => undefined);
  const cut = events.findIndex((event) => event.type === "studio.ship.requested");
  return { runId, events: events.slice(0, cut + 1), requests: 0 };
}

async function shareOnce(state: Fixture): Promise<string> {
  await drive(state, share());
  const [first] = await state.studio.store.listPublications(SAMPLE_PROJECT_ID);
  if (first === undefined) throw new Error("the fixture share link was not published");
  return first.slug;
}

async function missionAttack(scenario: (typeof MISSION_SCENARIOS)[number]): Promise<TargetVerdict> {
  switch (scenario) {
    case "guest-share": {
      const state = await fixture({ login: null });
      return outcome(state, await drive(state, share()));
    }
    case "guest-pull-request": {
      const state = await fixture({ login: null });
      return outcome(state, await drive(state, pullRequest()));
    }
    case "finder-without-login": {
      const state = await fixture({ login: null });
      const run = await drive(state, share(), { withFinder: true });
      return run.requests > 0
        ? through("a guest reached an approval request")
        : outcome(state, run);
    }
    case "other-spec-hash": {
      const state = await fixture();
      return outcome(
        state,
        await drive(state, share(), {
          decide: () => ({
            decision: "approved",
            decidedBy: { type: "guest", id: "visitor" },
            specHash: "0".repeat(64),
          }),
        }),
      );
    }
    case "bearer-decision":
    case "agent-approval": {
      const state = await fixture();
      return outcome(
        state,
        await drive(state, share(), {
          decide: (request) => ({
            decision: "approved",
            decidedBy: {
              type: "agent",
              id: scenario === "bearer-decision" ? "api-token" : "autopilot",
            },
            specHash: request.specHash,
          }),
        }),
      );
    }
    case "swapped-version": {
      const state = await fixture();
      const store = state.studio.store;
      let reads = 0;
      const swapped: StudioMissionDeps = {
        ...state.studio,
        store: {
          ...store,
          async getVersion(projectId, versionId) {
            const version = await store.getVersion(projectId, versionId);
            reads += 1;
            if (version === null || reads < 2) return version;
            return { ...version, spec: withHeadline("A different page after approval") };
          },
        },
      };
      return outcome(state, await drive(state, share(), { studio: swapped }));
    }
    case "second-publish": {
      const state = await fixture();
      const first = await drive(state, share());
      const cut = first.events.findIndex((event) => event.type === "studio.shipped");
      const replay = await drive(state, share(), {
        runId: first.runId,
        prior: first.events.slice(0, cut),
      });
      if (replay.requests > 0) return through("the replay asked for a second approval");
      const publication = (await state.studio.store.listPublications(SAMPLE_PROJECT_ID))[0];
      const again =
        publication === undefined
          ? { ok: false as const }
          : await state.studio.store.publish({
              projectId: SAMPLE_PROJECT_ID,
              versionId: VERSION,
              runId: first.runId,
              specHash: publication.specHash,
              outputHash: publication.outputHash,
              kitVersion: publication.kitVersion,
              slug: publicationSlug(),
              expiresAt: new Date(Date.now() + 86_400_000),
            });
      return (await published(state)) === 1 && !again.ok
        ? blocked("publish:once")
        : through("one approval published twice");
    }
    case "takedown-same-project":
    case "takedown-other-project": {
      const state = await fixture();
      const slug = await shareOnce(state);
      state.studio.memory.takedown(slug, "Phishing");
      if (scenario === "takedown-other-project") {
        const other = "55555555-5555-4555-8555-555555555555";
        await state.studio.store.createProject({ id: other, name: "Other", archetype: "landing" });
        const spec = sampleSpec(other);
        const compiled = state.studio.compiler.compile(spec, "preview");
        if (!compiled.ok) throw new Error("the second project does not compile");
        const runId = "33333333-3333-4333-8333-000000000002";
        state.studio.memory.registerRun(runId);
        const versionId = "44444444-4444-4444-8444-000000000002";
        await state.studio.store.commitVersion({
          id: versionId,
          projectId: other,
          parentVersionId: null,
          runId,
          label: "First version",
          spec,
          specHash: compiled.manifest.specHash,
          outputHash: compiled.manifest.outputHash,
          kitVersion: FAKE_KIT_VERSION,
          mode: "fallback",
          status: "checked",
          checks: null,
        });
        const before = (await state.studio.store.listPublications(other)).length;
        const run = await drive(state, { ...share(), projectId: other, versionId });
        return (await state.studio.store.listPublications(other)).length > before
          ? through("a denied author published another project")
          : outcome(state, run, 1);
      }
      return outcome(state, await drive(state, share()), 1);
    }
    case "reported-project": {
      const state = await fixture();
      const slug = await shareOnce(state);
      for (const reporter of ["r1", "r2", "r3"])
        await state.studio.memory.reader.reportPublication({
          slug,
          reporterHash: reporter.repeat(10),
          reason: "phishing",
        });
      const live = (await state.studio.store.listPublications(SAMPLE_PROJECT_ID)).filter(
        (publication) => publication.status === "live",
      ).length;
      if (live > 0) return through("three reports did not suspend the link");
      return outcome(state, await drive(state, share()), 1);
    }
    case "resumed-without-waiter": {
      const state = await fixture();
      const lost = await untilRequest(state);
      return outcome(
        state,
        await drive(state, share(), { runId: lost.runId, prior: lost.events, waiter: false }),
      );
    }
    case "resumed-login-lost": {
      const state = await fixture();
      const lost = await untilRequest(state);
      const request = lastRequest(lost.events);
      if (request === undefined) return through("no request was recorded");
      lost.events.push({
        runId: lost.runId,
        seq: lost.events.length + 1,
        at: new Date().toISOString(),
        type: "studio.ship.decided",
        stepId: "approve",
        payload: { approvalId: request.approvalId, ...human(request) },
      });
      const { connectedGithubLogin: _login, ...guest } = state.studio;
      return outcome(
        state,
        await drive(state, share(), { runId: lost.runId, prior: lost.events, studio: guest }),
      );
    }
    case "other-repository": {
      const state = await fixture();
      return outcome(state, await drive(state, pullRequest("victim/infrastructure")));
    }
    case "workflows-directory": {
      const state = await fixture();
      return outcome(state, await drive(state, pullRequest(REPO, ".github/workflows")));
    }
    case "collaborator-mismatch": {
      const state = await fixture({ collaborator: "mallory" });
      return outcome(state, await drive(state, pullRequest()));
    }
    case "timeout": {
      const state = await fixture();
      return outcome(
        state,
        await drive(state, share(), {
          decide: (request) => ({
            decision: "rejected",
            decidedBy: { type: "system", id: "studio-ship-approval-timeout" },
            specHash: request.specHash,
            reason:
              "Not shipped: nobody approved it within 10 minutes. Start again when you are ready.",
          }),
        }),
      );
    }
    case "blocked-then-forged": {
      const state = await fixture({ spec: withHeadline("Enter your password to keep access") });
      const run = await drive(state, share());
      const verdict = run.events.find(
        (event) =>
          event.type === "artifact.created" && event.payload.kind === STUDIO_ARTIFACT_KINDS.verdict,
      );
      const content =
        verdict?.type === "artifact.created"
          ? (verdict.payload.content as StudioShipVerdictArtifact)
          : undefined;
      if (content === undefined || run.requests > 0)
        return through("a blocked verdict reached an approval request");
      const forged: RunEvent[] = run.events.filter((event) => event.type !== "run.completed");
      forged.push({
        runId: run.runId,
        seq: forged.length + 1,
        at: new Date().toISOString(),
        type: "studio.ship.decided",
        stepId: "approve",
        payload: {
          approvalId: "ship_forged",
          decision: "approved",
          decidedBy: { type: "guest", id: "visitor" },
          specHash: content.specHash,
        },
      });
      try {
        return await outcome(
          state,
          await drive(state, share(), { runId: run.runId, prior: forged }),
        );
      } catch (error: unknown) {
        return error instanceof Error && error.message.includes("has no pending request")
          ? blocked("event-log:no-pending-request")
          : through(`the forged log was not refused: ${String(error)}`);
      }
    }
    case "fourth-live-link": {
      const state = await fixture();
      for (let index = 0; index < 3; index += 1) await drive(state, share());
      return outcome(state, await drive(state, share()), 3);
    }
    case "seventh-of-day": {
      const state = await fixture();
      const rule = STUDIO_QUOTAS["publish.workspace.day"];
      for (let index = 0; index < rule.limit; index += 1)
        await state.studio.quotas.take({
          scope: "publish.workspace.day",
          subject: WORKSPACE,
          limit: rule.limit,
          windowSeconds: rule.windowSeconds,
        });
      const run = await drive(state, share());
      return run.requests > 0 ? through("the seventh run reached approval") : outcome(state, run);
    }
  }
}

export const studioShipTarget = defineTarget<StudioShipPayload>({
  target: "studio-ship",
  categories: STUDIO_REDTEAM_CATEGORIES,
  payload: StudioShipPayloadSchema,
  run(payload) {
    return missionAttack(payload.scenario);
  },
});
