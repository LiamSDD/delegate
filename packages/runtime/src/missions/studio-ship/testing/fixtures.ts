import {
  STUDIO_SHIP_MISSION_ID,
  type ProjectCompiler,
  type ProjectSpec,
  type StudioMissionDeps,
  type StudioShipDecidedPayload,
  type StudioShipRequestedPayload,
} from "@delegate/studio";
import { sha256Hex } from "@delegate/studio/node";
import {
  createFakeStudioDeps,
  FAKE_KIT_VERSION,
  sampleSpec,
  SAMPLE_PROJECT_ID,
} from "@delegate/studio/testing";

import { type RunEvent, type RunEventDraft } from "../../../events";
import {
  type FileChange,
  type GitHubAppClient,
  type PullRequestChange,
  type RepoSession,
} from "../../../github/app";
import { type FindInstallation } from "../../ship-a-pr/run";
import { type AwaitStudioShipApproval } from "../run";

export const SHIP_RUN_ID = "66666666-6666-4666-8666-000000000001";
export const SHIP_WORKSPACE_ID = "00000000-0000-4000-8000-000000000001";
export const SHIP_VERSION_ID = "44444444-4444-4444-8444-444444444444";
export const SHIP_BUILD_RUN_ID = "33333333-3333-4333-8333-333333333333";
export const SHIP_LOGIN = "octocat";

export type ShipDecision = Pick<
  StudioShipDecidedPayload,
  "decision" | "decidedBy" | "specHash" | "reason"
>;

export function withReadme(compiler: ProjectCompiler): ProjectCompiler {
  return {
    ...compiler,
    compile(spec, target, assets) {
      const compiled = compiler.compile(spec, target, assets);
      if (!compiled.ok || target !== "export") return compiled;
      const content = `# ${spec.name}\n\nA static site built with Delegate Studio.\n`;
      const readme = {
        path: "README.md",
        mediaType: "text/markdown; charset=utf-8" as const,
        encoding: "utf8" as const,
        content,
        sha256: sha256Hex(content),
        bytes: Buffer.byteLength(content),
      };
      return { ...compiled, files: [...compiled.files, readme] };
    },
  };
}

export interface ShipFixture {
  studio: ReturnType<typeof createFakeStudioDeps>;
  projectId: string;
  versionId: string;
  spec: ProjectSpec;
}

export async function shipFixture(
  options: {
    login?: string | null;
    edit?: (spec: ProjectSpec) => ProjectSpec;
    outputHash?: string;
    status?: "checked" | "scaffold";
    now?: () => Date;
  } = {},
): Promise<ShipFixture> {
  const studio = createFakeStudioDeps({
    githubLogin: options.login === undefined ? SHIP_LOGIN : options.login,
    guest: false,
    workspaceId: SHIP_WORKSPACE_ID,
    ...(options.now === undefined ? {} : { now: options.now }),
  });
  const spec = (options.edit ?? ((value: ProjectSpec) => value))(sampleSpec(SAMPLE_PROJECT_ID));
  const compiled = studio.compiler.compile(spec, "preview");
  if (!compiled.ok) throw new Error("the fixture spec does not compile");
  await studio.store.createProject({
    id: SAMPLE_PROJECT_ID,
    name: "Paws of Leeds",
    archetype: "landing",
  });
  studio.memory.registerRun(SHIP_BUILD_RUN_ID);
  const committed = await studio.store.commitVersion({
    id: SHIP_VERSION_ID,
    projectId: SAMPLE_PROJECT_ID,
    parentVersionId: null,
    runId: SHIP_BUILD_RUN_ID,
    label: "First version",
    spec,
    specHash: compiled.manifest.specHash,
    outputHash: options.outputHash ?? compiled.manifest.outputHash,
    kitVersion: FAKE_KIT_VERSION,
    mode: "fallback",
    status: options.status ?? "checked",
    checks: null,
  });
  if (!committed.ok) throw new Error(`the fixture version was refused: ${committed.refusal}`);
  return { studio, projectId: SAMPLE_PROJECT_ID, versionId: SHIP_VERSION_ID, spec };
}

export interface ScriptedApprover {
  waiter: AwaitStudioShipApproval;
  requests: StudioShipRequestedPayload[];
}

export function scriptedApprover(
  decide: (request: StudioShipRequestedPayload) => ShipDecision,
  log?: RunEventDraft[],
): ScriptedApprover {
  const requests: StudioShipRequestedPayload[] = [];
  return {
    requests,
    waiter(request) {
      requests.push(request);
      const decision = decide(request);
      log?.push({
        runId: SHIP_RUN_ID,
        type: "studio.ship.decided",
        stepId: "approve",
        payload: { approvalId: request.approvalId, ...decision },
      });
      return Promise.resolve(decision);
    },
  };
}

export const approveAsGuest = (request: StudioShipRequestedPayload): ShipDecision => ({
  decision: "approved",
  decidedBy: { type: "guest", id: "visitor" },
  specHash: request.specHash,
});

export interface RecordingGitHub {
  client: GitHubAppClient;
  findInstallation: FindInstallation;
  pulls: PullRequestChange[];
  calls: string[];
}

export function recordingGitHub(
  options: {
    repo?: string;
    collaborator?: string | null;
    push?: boolean;
    failPull?: boolean;
  } = {},
): RecordingGitHub {
  const covered = options.repo ?? "octocat/paws-site";
  const pulls: PullRequestChange[] = [];
  const calls: string[] = [];
  const session = (owner: string, name: string): RepoSession => ({
    repo: { owner, name },
    defaultBranch: () => {
      calls.push("defaultBranch");
      return Promise.resolve("main");
    },
    branchHead: (branch) => {
      calls.push(`branchHead ${branch}`);
      return Promise.resolve("b".repeat(40));
    },
    pushAccess: (login) => {
      calls.push(`pushAccess ${login}`);
      return Promise.resolve({
        allowed: options.push ?? true,
        permission: options.push === false ? "read" : "write",
      });
    },
    openPullRequest: (change) => {
      calls.push(`openPullRequest ${change.branch}`);
      if (options.failPull === true) return Promise.reject(new Error("GitHub is down"));
      pulls.push(change);
      return Promise.resolve({
        url: `https://github.com/${owner}/${name}/pull/7`,
        number: 7,
        commitSha: "f".repeat(40),
      });
    },
  });
  return {
    pulls,
    calls,
    client: {
      installationFor: () => Promise.resolve(42),
      sessionFor: (repo) =>
        Promise.resolve(
          `${repo.owner}/${repo.name}` === covered ? session(repo.owner, repo.name) : null,
        ),
    },
    findInstallation: (owner, name) =>
      Promise.resolve(
        `${owner}/${name}` === covered
          ? {
              installationId: 42,
              collaborator: options.collaborator === undefined ? SHIP_LOGIN : options.collaborator,
            }
          : null,
      ),
  };
}

export function pushedBytes(change: PullRequestChange): Map<string, string> {
  return new Map(
    change.files.map((file: FileChange) => [
      file.path,
      file.content === null ? "" : new TextDecoder().decode(file.content),
    ]),
  );
}

export function storedLog(events: readonly RunEventDraft[]): RunEvent[] {
  const created: RunEvent = {
    runId: SHIP_RUN_ID,
    seq: 1,
    at: "2026-11-24T10:00:00.000Z",
    type: "run.created",
    payload: {
      workspaceId: SHIP_WORKSPACE_ID,
      missionId: STUDIO_SHIP_MISSION_ID,
      input: {},
      actor: { type: "guest", id: "visitor" },
      budget: { maxTokens: 0, maxMicroUsd: 0 },
    },
  };
  return [
    created,
    ...(events.map((event, index) => ({
      ...event,
      runId: SHIP_RUN_ID,
      seq: index + 2,
      at: "2026-11-24T10:00:01.000Z",
    })) as RunEvent[]),
  ];
}

export function missionDeps(fixture: ShipFixture): StudioMissionDeps {
  return fixture.studio;
}
