import { STUDIO_EMBED_ACTIVATE_TOOL as POLICY_TOOL, studioEmbedPolicy } from "@delegate/policy";
import {
  EMBED_COPY,
  embedApprovalId,
  STUDIO_EMBED_ACTIVATE_TOOL,
  STUDIO_EMBED_POLICY_ID,
  type BuildFile,
  type EmbedFilesResult,
  type StudioEmbedMissionDeps,
} from "@delegate/studio";
import { embedOutputHash, sha256Hex } from "@delegate/studio/node";
import {
  createFakeEmbedScanner,
  createMemoryEmbedApprovalDesk,
  createMemoryEmbedStore,
} from "@delegate/studio/testing";
import { describe, expect, it } from "vitest";

import { foldRun, type RunEvent, type RunEventDraft } from "../../events";
import { runMission } from "../../server";
import { scriptedProvider, testRun } from "../../testing/fakes";
import {
  runStudioEmbed,
  STUDIO_EMBED_APPROVAL_TTL_MS,
  STUDIO_EMBED_FAILURES,
  STUDIO_EMBED_NOT_AVAILABLE,
} from "./run";

const RUN_ID = "55555555-5555-4555-8555-000000000777";
const EMBED_ID = "66666666-6666-4666-8666-000000000001";
const PROJECT_ID = "11111111-1111-4111-8111-111111111111";
const VERSION_ID = "44444444-4444-4444-8444-444444444444";
const NEXT_VERSION_ID = "44444444-4444-4444-8444-444444444445";
const ORIGIN = "https://delegate-sites.example";
const START = Date.parse("2026-11-28T10:00:00Z");

function file(path: string, content: string, mediaType = "text/html; charset=utf-8"): BuildFile {
  const bytes = new TextEncoder().encode(content);
  return { path, mediaType, bytes, sha256: sha256Hex(bytes) };
}

const CLEAN = [
  file("index.html", "<!doctype html><title>Paws</title><p>Dog walks in Leeds</p>"),
  file("assets/app.css", "body{margin:0}", "text/css; charset=utf-8"),
];
const NEXT_CLEAN = [file("index.html", "<!doctype html><title>Paws</title><p>New prices</p>")];
const LURE = [file("index.html", '<form><label>Password</label><input type="password"></form>')];

interface Fixture {
  deps: StudioEmbedMissionDeps;
  memory: ReturnType<typeof createMemoryEmbedStore>;
  desk: ReturnType<typeof createMemoryEmbedApprovalDesk>;
  builds: Map<string, EmbedFilesResult>;
}

async function fixture(
  options: {
    files?: BuildFile[];
    kind?: "static" | "deployment";
    originEnabled?: boolean;
  } = {},
): Promise<Fixture> {
  const memory = createMemoryEmbedStore({ newId: () => EMBED_ID });
  const kind = options.kind ?? "static";
  const created = await memory.embeds.create({
    projectId: PROJECT_ID,
    kind,
    versionId: kind === "static" ? VERSION_ID : null,
    deploymentUrl: kind === "static" ? null : "https://app.example.com/",
    origins: ["https://shop.example.com"],
    createdBy: "visitor",
  });
  if (!created.ok) throw new Error(created.refusal);
  const desk = createMemoryEmbedApprovalDesk();
  const builds = new Map<string, EmbedFilesResult>([
    [VERSION_ID, { ok: true, files: options.files ?? CLEAN }],
  ]);
  const deps: StudioEmbedMissionDeps = {
    origin:
      options.originEnabled === false
        ? { enabled: false, reason: "unset" }
        : { enabled: true, origin: ORIGIN },
    embeds: memory.embeds,
    scanner: createFakeEmbedScanner(),
    files: (_embed, versionId) =>
      Promise.resolve(builds.get(versionId) ?? { ok: false, refusal: "not_found" }),
    approvals: desk,
  };
  return { deps, memory, desk, builds };
}

function stored(events: readonly RunEventDraft[], at: number, from = 0): RunEvent[] {
  return events.map((event, index) => ({
    ...event,
    seq: from + index + 1,
    at: new Date(at).toISOString(),
  }));
}

async function invoke(
  target: Fixture,
  options: { prior?: RunEvent[]; clock?: number; versionId?: string } = {},
) {
  const run = testRun({
    provider: scriptedProvider("none", []),
    policies: [studioEmbedPolicy],
    clock: () => options.clock ?? START,
  });
  const result = await runStudioEmbed({
    ctx: { ...run.ctx, runId: RUN_ID },
    input: {
      embedId: EMBED_ID,
      ...(options.versionId === undefined ? {} : { versionId: options.versionId }),
    },
    deps: target.deps,
    ...(options.prior === undefined ? {} : { priorEvents: options.prior }),
  });
  return { ...result, events: run.events };
}

const types = (events: readonly RunEventDraft[]) => events.map((event) => event.type);

function failure(events: readonly RunEventDraft[]) {
  const failed = events.find((event) => event.type === "run.failed");
  return failed?.type === "run.failed" ? failed.payload.error : undefined;
}

async function activated(target: Fixture, versionId?: string) {
  const first = await invoke(target, versionId === undefined ? {} : { versionId });
  const scanned = first.events.find((event) => event.type === "studio.embed.scanned");
  if (scanned?.type !== "studio.embed.scanned") throw new Error("no scan");
  target.desk.decide(embedApprovalId(scanned.payload.outputHash), {
    decision: "approved",
    decidedBy: { type: "guest", id: "guest-1" },
  });
  const prior = stored(first.events, START);
  const second = await invoke(target, {
    prior,
    clock: START + 60_000,
    ...(versionId === undefined ? {} : { versionId }),
  });
  return { first, second, prior, scanned };
}

describe("studio-embed mission", () => {
  it("uses the policy package's tool name", () => {
    expect(STUDIO_EMBED_ACTIVATE_TOOL).toBe(POLICY_TOOL);
  });

  it("fails honestly without dependencies or a public address", async () => {
    const events: RunEventDraft[] = [];
    const result = await runMission({
      runId: "run_1",
      missionId: "studio-embed",
      input: { embedId: EMBED_ID },
      context: { audience: "public-demo", classification: "public" },
      env: {},
      emit: (event) => {
        events.push(event);
        return Promise.resolve();
      },
    });
    expect(result.status).toBe("failed");
    expect(failure(events)).toMatchObject({ code: STUDIO_EMBED_NOT_AVAILABLE.code });
    const off = await invoke(await fixture({ originEnabled: false }));
    expect(failure(off.events)).toEqual(STUDIO_EMBED_FAILURES.originUnset);
    expect(STUDIO_EMBED_FAILURES.originUnset.message).toBe(EMBED_COPY.originUnset);
  });

  it("scans a clean build, asks for approval of the exact bytes, yields, then activates", async () => {
    const target = await fixture();
    const { first, second, prior, scanned } = await activated(target);
    expect(first.outcome).toBe("yielded");
    expect(types(first.events)).toEqual([
      "plan.proposed",
      "plan.approved",
      "step.started",
      "step.completed",
      "step.started",
      "studio.embed.scanned",
      "step.completed",
      "step.started",
      "policy.decided",
      "approval.requested",
    ]);
    expect(scanned.payload).toMatchObject({
      embedId: EMBED_ID,
      versionId: VERSION_ID,
      verdict: "publish",
      outputHash: embedOutputHash(CLEAN),
    });
    expect(first.events.find((event) => event.type === "policy.decided")).toMatchObject({
      payload: { decision: "require_approval", tool: STUDIO_EMBED_ACTIVATE_TOOL },
    });
    expect(first.events.find((event) => event.type === "approval.requested")).toMatchObject({
      payload: { policyId: STUDIO_EMBED_POLICY_ID, reason: EMBED_COPY.consent },
    });
    expect(target.desk.opened).toEqual([
      expect.objectContaining({
        kind: "studio-embed",
        approvalId: embedApprovalId(embedOutputHash(CLEAN)),
        embedId: EMBED_ID,
        versionId: VERSION_ID,
        outputHash: embedOutputHash(CLEAN),
        paths: ["assets/app.css", "index.html"],
        files: 2,
        publicOrigin: ORIGIN,
      }),
    ]);
    expect(first.status).toBe("pending");

    expect(second.outcome).toBe("completed");
    expect(second.status).toBe("active");
    expect(types(second.events)).toEqual([
      "approval.resolved",
      "step.completed",
      "step.started",
      "studio.embed.activated",
      "artifact.created",
      "step.completed",
      "run.completed",
    ]);
    const activation = second.events.find((event) => event.type === "studio.embed.activated");
    expect(activation).toMatchObject({
      payload: { embedId: EMBED_ID, versionId: VERSION_ID, outputHash: scanned.payload.outputHash },
    });
    const embed = await target.memory.embeds.get(EMBED_ID);
    expect(embed).toMatchObject({ status: "active", outputHash: scanned.payload.outputHash });
    expect(target.memory.snapshot(EMBED_ID).map((entry) => entry.path)).toEqual([
      "index.html",
      "assets/app.css",
    ]);

    const log = [...prior, ...stored(second.events, START + 60_000, prior.length)];
    const created: RunEvent = {
      runId: RUN_ID,
      seq: 0,
      at: new Date(START).toISOString(),
      type: "run.created",
      payload: {
        workspaceId: "ws_1",
        missionId: "studio-embed",
        input: { embedId: EMBED_ID },
        actor: { type: "guest", id: "guest-1" },
        budget: { maxTokens: 1000, maxMicroUsd: 0 },
      },
    };
    expect(foldRun([created, ...log]).studio?.embed?.activated?.outputHash).toBe(
      scanned.payload.outputHash,
    );
    const again = await invoke(target, { prior: log, clock: START + 120_000 });
    expect(again.outcome).toBe("completed");
    expect(types(again.events)).toEqual(["run.completed"]);
  });

  it("blocks a build with a password field and asks for no approval", async () => {
    const target = await fixture({ files: LURE });
    const result = await invoke(target);
    expect(result.outcome).toBe("failed");
    expect(result.status).toBe("blocked");
    const scanned = result.events.find((event) => event.type === "studio.embed.scanned");
    expect(scanned).toMatchObject({ payload: { verdict: "blocked" } });
    expect(types(result.events)).not.toContain("approval.requested");
    expect(failure(result.events)).toEqual(STUDIO_EMBED_FAILURES.blocked);
    expect((await target.memory.embeds.get(EMBED_ID))?.status).toBe("blocked");
    expect(target.desk.opened).toEqual([]);
  });

  it("leaves the embed pending when the owner declines", async () => {
    const target = await fixture();
    const first = await invoke(target);
    const scanned = first.events.find((event) => event.type === "studio.embed.scanned");
    if (scanned?.type !== "studio.embed.scanned") throw new Error("no scan");
    target.desk.decide(embedApprovalId(scanned.payload.outputHash), {
      decision: "rejected",
      decidedBy: { type: "guest", id: "guest-1" },
    });
    const second = await invoke(target, { prior: stored(first.events, START) });
    expect(second.outcome).toBe("completed");
    expect(types(second.events)).not.toContain("studio.embed.activated");
    expect((await target.memory.embeds.get(EMBED_ID))?.status).toBe("pending");
  });

  it("refuses an approval that no person gave, and expires an unanswered one", async () => {
    const target = await fixture();
    const first = await invoke(target);
    const scanned = first.events.find((event) => event.type === "studio.embed.scanned");
    if (scanned?.type !== "studio.embed.scanned") throw new Error("no scan");
    const prior = stored(first.events, START);
    const late = await invoke(target, { prior, clock: START + STUDIO_EMBED_APPROVAL_TTL_MS + 1 });
    expect(failure(late.events)).toEqual(STUDIO_EMBED_FAILURES.approvalExpired);

    target.desk.decide(embedApprovalId(scanned.payload.outputHash), {
      decision: "approved",
      decidedBy: { type: "agent", id: "builder" },
    });
    const agent = await invoke(target, { prior, clock: START + 60_000 });
    expect(failure(agent.events)).toEqual(STUDIO_EMBED_FAILURES.notHuman);
    expect((await target.memory.embeds.get(EMBED_ID))?.status).toBe("pending");
  });

  it("keeps the old version serving when a re-pointed version fails the scan", async () => {
    const target = await fixture();
    await activated(target);
    target.builds.set(NEXT_VERSION_ID, { ok: true, files: LURE });
    const repoint = await invoke(target, { versionId: NEXT_VERSION_ID });
    expect(repoint.outcome).toBe("failed");
    expect(repoint.status).toBe("active");
    const embed = await target.memory.embeds.get(EMBED_ID);
    expect(embed).toMatchObject({
      status: "active",
      versionId: VERSION_ID,
      outputHash: embedOutputHash(CLEAN),
    });
  });

  it("re-points an active embed to a new version after its own scan and approval", async () => {
    const target = await fixture();
    await activated(target);
    target.builds.set(NEXT_VERSION_ID, { ok: true, files: NEXT_CLEAN });
    const { second } = await activated(target, NEXT_VERSION_ID);
    expect(second.outcome).toBe("completed");
    expect(await target.memory.embeds.get(EMBED_ID)).toMatchObject({
      status: "active",
      versionId: NEXT_VERSION_ID,
      outputHash: embedOutputHash(NEXT_CLEAN),
    });
  });

  it("refuses a server build before any scan", async () => {
    const target = await fixture();
    target.builds.set(VERSION_ID, { ok: false, refusal: "static_only" });
    const result = await invoke(target);
    expect(failure(result.events)).toEqual(STUDIO_EMBED_FAILURES.staticOnly);
    expect(failure(result.events)?.code).toBe("static_only");
    expect(types(result.events)).not.toContain("studio.embed.scanned");
    const deployment = await invoke(await fixture({ kind: "deployment" }));
    expect(failure(deployment.events)).toEqual(STUDIO_EMBED_FAILURES.staticOnly);
    expect(types(deployment.events)).not.toContain("studio.embed.scanned");
  });

  it("activates nothing when the bytes changed after the scan", async () => {
    const target = await fixture();
    const first = await invoke(target);
    const scanned = first.events.find((event) => event.type === "studio.embed.scanned");
    if (scanned?.type !== "studio.embed.scanned") throw new Error("no scan");
    target.desk.decide(embedApprovalId(scanned.payload.outputHash), {
      decision: "approved",
      decidedBy: { type: "member", id: "owner-1" },
    });
    target.builds.set(VERSION_ID, { ok: true, files: NEXT_CLEAN });
    const second = await invoke(target, { prior: stored(first.events, START) });
    expect(failure(second.events)).toEqual(STUDIO_EMBED_FAILURES.integrity);
    expect(types(second.events)).not.toContain("studio.embed.activated");
    expect((await target.memory.embeds.get(EMBED_ID))?.status).toBe("pending");
  });

  it("refuses a revoked or unknown embed", async () => {
    const target = await fixture();
    await target.memory.embeds.setStatus(EMBED_ID, "revoked");
    expect(failure((await invoke(target)).events)).toEqual(STUDIO_EMBED_FAILURES.revoked);
    const empty = await fixture();
    const unknown = await runStudioEmbed({
      ctx: { ...testRun({ provider: scriptedProvider("none", []) }).ctx, runId: RUN_ID },
      input: { embedId: "66666666-6666-4666-8666-000000000099" },
      deps: empty.deps,
    });
    expect(unknown.outcome).toBe("failed");
  });
});
