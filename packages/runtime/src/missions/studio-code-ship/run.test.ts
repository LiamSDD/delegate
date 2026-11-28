import {
  studioCodeShipConnectedPolicy,
  studioCodeShipGuestPolicy,
  type Policy,
} from "@delegate/policy";
import {
  DeployHandoffSchema,
  STUDIO_ARTIFACT_KINDS,
  type CodeFile,
  type StudioCodeMissionDeps,
} from "@delegate/studio";
import { codeFile, codeSourceHash, sha256Hex } from "@delegate/studio/node";
import { createFakeStudioCodeDeps } from "@delegate/studio/testing";
import { describe, expect, it } from "vitest";

import { createRunContext } from "../../agent/context";
import { createRunEmitter } from "../../agent/emitter";
import { Budget } from "../../budget";
import { type RunEventDraft } from "../../events";
import { runMission } from "../../server";
import { loadCodeTemplates } from "../../studio-code";
import { TEST_MODELS_CONFIG, scriptedProvider, textTurn } from "../../testing/fakes";
import { type ToolApprovalGate, type ToolApprovalRequest } from "../../tools/approvals";
import { recordingGitHub, SHIP_LOGIN } from "../studio-ship/testing/fixtures";
import {
  STUDIO_CODE_SHIP_FAILURES,
  STUDIO_CODE_SHIP_NOT_AVAILABLE,
  runStudioCodeShip,
} from "./run";

const RUN = "55555555-5555-4555-8555-555555555501";
const BUILD_RUN = "55555555-5555-4555-8555-555555555502";
const SCAFFOLD_RUN = "55555555-5555-4555-8555-555555555503";
const PROJECT = "77777777-7777-4777-8777-777777777701";
const SCAFFOLD = "88888888-8888-4888-8888-888888888801";
const VERSION = "88888888-8888-4888-8888-888888888802";
const REPO = "octocat/paws-site";

const templates = loadCodeTemplates();
const manifest = templates.get("next-fullstack");
if (manifest === null) throw new Error("next-fullstack template missing");

async function setup(options: { login?: string | null; modelFile?: CodeFile } = {}) {
  const fake = createFakeStudioCodeDeps({ guest: false });
  fake.memory.registerRun(SCAFFOLD_RUN);
  fake.memory.registerRun(BUILD_RUN);
  const mission: StudioCodeMissionDeps = {
    ...fake,
    templates,
    ...(options.login === null ? {} : { connectedGithubLogin: options.login ?? SHIP_LOGIN }),
  };
  await mission.store.createProject({
    id: PROJECT,
    name: "Paws app",
    templateId: "next-fullstack",
  });
  const sources = templates.files("next-fullstack");
  const scaffold = await mission.store.commitVersion({
    id: SCAFFOLD,
    projectId: PROJECT,
    parentVersionId: null,
    runId: SCAFFOLD_RUN,
    templateId: "next-fullstack",
    templateVersion: manifest?.version ?? "1.0.0",
    files: sources.map((file) => ({ ...file, source: "template" as const })),
    status: "scaffold",
    buildHash: null,
  });
  expect(scaffold.ok).toBe(true);
  const model =
    options.modelFile ??
    codeFile(
      "lib/features/bookings.ts",
      "export function bookingLabel(count: number): string {\n  return `${String(count)} bookings`;\n}\n",
    );
  const verified = await mission.store.commitVersion({
    id: VERSION,
    projectId: PROJECT,
    parentVersionId: SCAFFOLD,
    runId: BUILD_RUN,
    templateId: "next-fullstack",
    templateVersion: manifest?.version ?? "1.0.0",
    files: [
      ...sources.map((file) => ({ ...file, source: "template" as const })),
      { ...model, source: "model" as const },
    ],
    status: "verified",
    buildHash: null,
  });
  expect(verified.ok).toBe(true);
  return mission;
}

function context(policies: Policy[]) {
  const events: RunEventDraft[] = [];
  const ctx = createRunContext({
    runId: RUN,
    workspaceId: "00000000-0000-4000-8000-000000000001",
    audience: "public-demo",
    classification: "public",
    config: TEST_MODELS_CONFIG,
    env: {},
    emitter: createRunEmitter((event) => {
      events.push(event);
      return Promise.resolve();
    }),
    budget: new Budget({ run: { maxTokens: 1_000, maxMicroUsd: 0 }, steps: {} }),
    policies,
    createProvider: () => scriptedProvider("fake", () => textTurn("unused")),
    now: () => new Date("2026-11-28T10:00:00Z"),
    sleep: () => Promise.resolve(),
  });
  return { ctx, events };
}

function approver(resolution: "approved" | "rejected" = "approved") {
  const requests: ToolApprovalRequest[] = [];
  const gate: ToolApprovalGate = {
    decide(request) {
      requests.push(request);
      return Promise.resolve({ resolution, resolvedBy: { type: "guest", id: "visitor" } });
    },
  };
  return { gate, requests };
}

const input = { projectId: PROJECT, versionId: VERSION, repo: REPO };
const types = (events: readonly RunEventDraft[]) => events.map((event) => event.type);

describe("studio-code-ship mission", () => {
  it("fails honestly and opens no pull request when the code tier is not wired", async () => {
    const events: RunEventDraft[] = [];
    const result = await runMission({
      runId: "run_1",
      missionId: "studio-code-ship",
      input: {
        projectId: "00000000-0000-4000-8000-000000000001",
        versionId: "00000000-0000-4000-8000-000000000002",
        repo: "octocat/habits",
      },
      context: { audience: "public-demo", classification: "public" },
      env: {},
      emit: (event) => {
        events.push(event);
        return Promise.resolve();
      },
    });
    expect(result.status).toBe("failed");
    expect(events.map((event) => event.type)).toEqual(["run.failed"]);
    expect(events[0]).toMatchObject({
      payload: { error: { code: STUDIO_CODE_SHIP_NOT_AVAILABLE.code } },
    });
  });

  it("asks for approval of the exact file hashes before opening a PR", async () => {
    const mission = await setup();
    const github = recordingGitHub();
    const approvals = approver();
    const { ctx, events } = context([studioCodeShipConnectedPolicy]);
    const status = await runStudioCodeShip({
      ctx,
      input,
      deps: mission,
      github: github.client,
      findInstallation: github.findInstallation,
      approvals: approvals.gate,
    });
    expect(status).toBe("completed");
    const order = types(events);
    expect(order.indexOf("approval.requested")).toBeLessThan(order.indexOf("tool.called"));
    expect(order.indexOf("studio.code.ship.approved")).toBeLessThan(
      order.indexOf("studio.code.ship.opened"),
    );
    expect(approvals.requests).toHaveLength(1);
    const request = approvals.requests[0];
    if (request === undefined) throw new Error("no approval request");
    expect(request.argsSha256).toBe(sha256Hex(request.argsJson));
    const args = JSON.parse(request.argsJson) as {
      files: { path: string; sha256: string; bytes: number }[];
      filesHash: string;
    };
    expect(github.pulls).toHaveLength(1);
    const pushed = github.pulls[0]?.files ?? [];
    expect(pushed.map((file) => file.path)).toEqual(args.files.map((file) => file.path));
    for (const file of pushed) {
      const pin = args.files.find((entry) => entry.path === file.path);
      expect(file.content === null ? "" : sha256Hex(file.content)).toBe(pin?.sha256);
    }
    expect(pushed.map((file) => file.path)).toEqual(
      expect.arrayContaining(["package.json", "package-lock.json", "lib/features/bookings.ts"]),
    );
    expect(pushed.some((file) => file.path === "template.json" || file.path.startsWith("."))).toBe(
      false,
    );
    expect(github.pulls[0]?.body).not.toMatch(/delegate-preview-only-/);
  });

  it("re-checks the env manifest and refuses a literal key", async () => {
    const literal = ["sk", "live", "abcdefghijklmnop"].join("_");
    const mission = await setup({
      modelFile: codeFile("lib/features/pay.ts", `export const key = "${literal}";\n`),
    });
    const github = recordingGitHub();
    const approvals = approver();
    const { ctx, events } = context([studioCodeShipConnectedPolicy]);
    const status = await runStudioCodeShip({
      ctx,
      input,
      deps: mission,
      github: github.client,
      findInstallation: github.findInstallation,
      approvals: approvals.gate,
    });
    expect(status).toBe("completed");
    expect(approvals.requests).toHaveLength(0);
    expect(github.pulls).toHaveLength(0);
    expect(types(events)).not.toContain("tool.called");
    const completed = events.find((event) => event.type === "run.completed");
    expect(JSON.stringify(completed?.payload)).toContain("Not shipped");
    expect(JSON.stringify(events)).not.toContain(literal);
  });

  it("guest tier is refused with studio-code-ship-guest", async () => {
    const mission = await setup({ login: null });
    const github = recordingGitHub();
    const approvals = approver();
    const { ctx, events } = context([studioCodeShipGuestPolicy]);
    const status = await runStudioCodeShip({
      ctx,
      input,
      deps: mission,
      github: github.client,
      findInstallation: github.findInstallation,
      approvals: approvals.gate,
    });
    expect(status).toBe("failed");
    const decided = events.find((event) => event.type === "policy.decided");
    expect(decided?.payload).toMatchObject({
      decision: "deny",
      policyId: "studio-code-ship-guest",
    });
    expect(events.find((event) => event.type === "run.failed")?.payload).toMatchObject({
      error: { code: STUDIO_CODE_SHIP_FAILURES.notAuthorised.code },
    });
    expect(approvals.requests).toHaveLength(0);
    expect(github.pulls).toHaveLength(0);
    expect(github.calls).toEqual([]);
  });

  it("writes a deploy-handoff artifact with the Deploy to Vercel link", async () => {
    const mission = await setup();
    const github = recordingGitHub();
    const { ctx, events } = context([studioCodeShipConnectedPolicy]);
    await runStudioCodeShip({
      ctx,
      input,
      deps: mission,
      github: github.client,
      findInstallation: github.findInstallation,
      approvals: approver().gate,
    });
    const artifact = events.find(
      (event) =>
        event.type === "artifact.created" &&
        event.payload.kind === STUDIO_ARTIFACT_KINDS.deployHandoff,
    );
    if (artifact?.type !== "artifact.created") throw new Error("no hand-off");
    const handoff = DeployHandoffSchema.parse(artifact.payload.content);
    expect(handoff.deployUrl).toContain("https://vercel.com/new/clone");
    expect(handoff.pullRequestUrl).toBe(`https://github.com/${REPO}/pull/7`);
    expect(new URL(handoff.deployUrl ?? "").searchParams.get("env")).toContain("DATABASE_URL");
    expect(JSON.stringify(handoff)).not.toMatch(/delegate-preview-only-/);
    expect(events.find((event) => event.type === "studio.code.ship.opened")?.payload).toMatchObject(
      { pullRequestUrl: `https://github.com/${REPO}/pull/7`, repo: REPO, base: "main" },
    );
  });

  it("opens nothing when the approval is rejected", async () => {
    const mission = await setup();
    const github = recordingGitHub();
    const { ctx, events } = context([studioCodeShipConnectedPolicy]);
    const status = await runStudioCodeShip({
      ctx,
      input,
      deps: mission,
      github: github.client,
      findInstallation: github.findInstallation,
      approvals: approver("rejected").gate,
    });
    expect(status).toBe("completed");
    expect(github.pulls).toHaveLength(0);
    expect(types(events)).not.toContain("studio.code.ship.approved");
  });

  it("refuses files that changed after approval", async () => {
    const mission = await setup();
    let reads = 0;
    const tampered: StudioCodeMissionDeps = {
      ...mission,
      store: {
        ...mission.store,
        async getVersion(projectId, versionId) {
          reads += 1;
          const stored = await mission.store.getVersion(projectId, versionId);
          if (stored === null || reads < 2) return stored;
          const swapped = codeFile("lib/features/bookings.ts", "export const changed = 1;\n");
          const files = stored.files.map((file) => (file.path === swapped.path ? swapped : file));
          return {
            version: { ...stored.version, sourceHash: codeSourceHash(files) },
            files,
          };
        },
      },
    };
    const github = recordingGitHub();
    const { ctx } = context([studioCodeShipConnectedPolicy]);
    const status = await runStudioCodeShip({
      ctx,
      input,
      deps: tampered,
      github: github.client,
      findInstallation: github.findInstallation,
      approvals: approver().gate,
    });
    expect(status).toBe("failed");
    expect(github.pulls).toHaveLength(0);
  });

  it("refuses a repository the connected account did not install the app on", async () => {
    const mission = await setup({ login: "someone-else" });
    const github = recordingGitHub();
    const approvals = approver();
    const { ctx } = context([studioCodeShipConnectedPolicy]);
    const status = await runStudioCodeShip({
      ctx,
      input,
      deps: mission,
      github: github.client,
      findInstallation: github.findInstallation,
      approvals: approvals.gate,
    });
    expect(status).toBe("failed");
    expect(approvals.requests).toHaveLength(0);
    expect(github.pulls).toHaveLength(0);
  });
});
