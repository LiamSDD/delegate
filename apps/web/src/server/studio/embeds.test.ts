import { randomUUID } from "node:crypto";

import {
  createDbStudioStore,
  runs,
  studioProjects,
  studioVersions,
  withTenant,
} from "@delegate/db";
import { createEmbedFileCollector } from "@delegate/runtime";
import {
  EMBED_COPY,
  EMBED_LIMITS,
  EmbedSchema,
  fillCounts,
  ProjectSpecSchema,
  type Embed,
  type EmbedScanner,
} from "@delegate/studio";
import { embedOutputHash, sha256Hex } from "@delegate/studio/node";
import { createFakeCompiler, createFakeEmbedScanner, sampleSpec } from "@delegate/studio/testing";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { ApiDeps } from "../api";
import { createApiToken } from "../api-tokens";
import { type AppDatabase, createPgliteAppDatabase } from "../db";
import { createRuntimeRunner } from "../runtime-runner";
import { readAllEvents } from "../runs";
import { createRateLimiter, resolveGuest, signSession, type GuestSession } from "../session";
import { codeProjectStore } from "./code-store";
import { embedApprovalDesk, embedStore } from "./embed-store";
import {
  EMBED_API_COPY,
  embedSnippet,
  handleActivateEmbed,
  handleCreateEmbed,
  handleEmbedDecision,
  handleGetEmbed,
  handleListEmbeds,
  handleRevokeEmbed,
  handleUpdateEmbedOrigins,
  type EmbedView,
} from "./embeds";
import { studioPublicOrigin } from "./public-origin";
import { STUDIO_ON, STUDIO_TEST_ORIGIN, STUDIO_TEST_SECRET, studioTestDeps } from "./testing";

const PUBLIC_ORIGIN = "http://127.0.0.1:3100";
const ENV = { ...STUDIO_ON, STUDIO_PUBLIC_ORIGIN: PUBLIC_ORIGIN };
const OFF = { NODE_ENV: "production", DELEGATE_STUDIO: "0", STUDIO_PUBLIC_ORIGIN: PUBLIC_ORIGIN };
const SITE = "https://shop.example.com";
const PUBLIC_IP = "93.184.216.34";
const compiler = createFakeCompiler();

let app: AppDatabase;

beforeAll(async () => {
  app = await createPgliteAppDatabase();
}, 120_000);

afterAll(async () => {
  await app.close();
});

interface Guest {
  session: GuestSession;
  cookie: string;
}

async function guest(): Promise<Guest> {
  const { session } = await resolveGuest(app, undefined, STUDIO_TEST_SECRET);
  return { session, cookie: `delegate_session=${signSession(session, STUDIO_TEST_SECRET)}` };
}

function jsonbOrder(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(jsonbOrder);
  if (value === null || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value)
      .sort(([a], [b]) => a.length - b.length || (a < b ? -1 : a > b ? 1 : 0))
      .map(([key, entry]) => [key, jsonbOrder(entry)]),
  );
}

async function seedProject(owner: Guest) {
  const projectId = randomUUID();
  await withTenant(app.db, owner.session.userId, (tx) =>
    tx.insert(studioProjects).values({
      id: projectId,
      workspaceId: owner.session.workspaceId,
      name: "Paws of Leeds",
      archetype: "landing",
    }),
  );
  const versionId = await seedVersion(owner, projectId, 0);
  return { projectId, versionId };
}

async function seedVersion(owner: Guest, projectId: string, number: number, headline?: string) {
  const sample = sampleSpec(projectId);
  if (headline !== undefined) {
    const hero = sample.pages[0]?.blocks[0];
    if (hero === undefined) throw new Error("the sample spec has no hero");
    hero.slots = { ...hero.slots, headline };
  }
  const spec = ProjectSpecSchema.parse(jsonbOrder(sample));
  const compiled = compiler.compile(spec, "preview");
  if (!compiled.ok) throw new Error("fixture does not compile");
  const versionId = await withTenant(app.db, owner.session.userId, async (tx) => {
    const [run] = await tx
      .insert(runs)
      .values({ workspaceId: owner.session.workspaceId, mission: "studio", input: {} })
      .returning({ id: runs.id });
    const [version] = await tx
      .insert(studioVersions)
      .values({
        projectId,
        workspaceId: owner.session.workspaceId,
        number,
        runId: run?.id ?? "",
        label: `Version ${String(number)}`,
        spec,
        specHash: compiled.manifest.specHash,
        outputHash: compiled.manifest.outputHash,
        kitVersion: compiled.manifest.kitVersion,
        mode: "fallback",
        status: "checked",
        blocks: fillCounts(spec),
      })
      .returning({ id: studioVersions.id });
    return version?.id ?? "";
  });
  return versionId;
}

async function seedViteBuild(owner: Guest) {
  const store = codeProjectStore(app, owner.session);
  const projectId = randomUUID();
  const created = await store.createProject({
    id: projectId,
    name: "Todos",
    templateId: "vite-react",
  });
  if (!created.ok) throw new Error(created.refusal);
  const [run] = await withTenant(app.db, owner.session.userId, (tx) =>
    tx
      .insert(runs)
      .values({ workspaceId: owner.session.workspaceId, mission: "studio-code", input: {} })
      .returning({ id: runs.id }),
  );
  const encode = (text: string) => new TextEncoder().encode(text);
  const build = [
    {
      path: "index.html",
      mediaType: "text/html; charset=utf-8",
      text: '<!doctype html><div id="root"></div><script defer src="./assets/app.js"></script>',
    },
    {
      path: "assets/app.js",
      mediaType: "text/javascript; charset=utf-8",
      text: 'document.getElementById("root").textContent = "Todos";',
    },
  ].map((entry) => {
    const bytes = encode(entry.text);
    return { path: entry.path, mediaType: entry.mediaType, bytes, sha256: sha256Hex(bytes) };
  });
  const buildHash = embedOutputHash(build);
  const source = "export const x = 1;\n";
  const committed = await store.commitVersion({
    id: randomUUID(),
    projectId,
    parentVersionId: null,
    runId: run?.id ?? "",
    templateId: "vite-react",
    templateVersion: "1.0.0",
    files: [
      {
        path: "src/x.ts",
        content: source,
        sha256: sha256Hex(source),
        bytes: source.length,
        source: "model",
      },
    ],
    status: "verified",
    buildHash,
  });
  if (!committed.ok) throw new Error(committed.refusal);
  const put = await store.putBuild({
    projectId,
    versionId: committed.value.id,
    buildHash,
    files: build,
  });
  if (!put.ok) throw new Error(put.refusal);
  return { projectId, versionId: committed.value.id, buildHash };
}

type TestDeps = ApiDeps & { tasks: (() => Promise<void>)[] };

function apiDeps(
  overrides: Partial<ApiDeps> = {},
  scanner: EmbedScanner = createFakeEmbedScanner(),
): TestDeps {
  return studioTestDeps(app, createRuntimeRunner({ env: {} }), {
    studioEmbed: (target, ctx) => {
      const session = { userId: ctx.userId, workspaceId: ctx.workspaceId };
      return Promise.resolve({
        origin: studioPublicOrigin(STUDIO_TEST_ORIGIN, ENV),
        embeds: embedStore(target, session),
        scanner,
        files: createEmbedFileCollector({
          studio: createDbStudioStore(target.db, session),
          compiler,
          code: codeProjectStore(target, session),
        }),
        approvals: embedApprovalDesk(target, ctx),
      });
    },
    ...overrides,
  });
}

function dns(table: Record<string, string[]> = { "app.example.com": [PUBLIC_IP] }) {
  const asked: string[] = [];
  return {
    asked,
    resolveDns: (host: string) => {
      asked.push(host);
      return Promise.resolve(table[host] ?? []);
    },
  };
}

function request(
  route: string,
  owner: Guest,
  init: { method?: string; body?: unknown; site?: string | null } = {},
): Request {
  const site = init.site === undefined ? "same-origin" : init.site;
  return new Request(`${STUDIO_TEST_ORIGIN}${route}`, {
    method: init.method ?? (init.body === undefined ? "GET" : "POST"),
    headers: {
      origin: STUDIO_TEST_ORIGIN,
      host: "localhost:3000",
      cookie: owner.cookie,
      "x-forwarded-for": "198.51.100.23",
      ...(site === null ? {} : { "sec-fetch-site": site }),
      ...(init.body === undefined ? {} : { "content-type": "application/json" }),
    },
    ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
  });
}

async function drain(deps: { tasks: (() => Promise<void>)[] }) {
  while (deps.tasks.length > 0) await deps.tasks.shift()?.();
}

async function errorOf(response: Response) {
  return (
    (await response.json()) as { error: { code: string; message: string; issues?: string[] } }
  ).error;
}

async function createStatic(
  owner: Guest,
  deps: TestDeps,
  project: { projectId: string; versionId: string },
) {
  const response = await handleCreateEmbed(
    request(`/api/studio/projects/${project.projectId}/embeds`, owner, {
      body: { kind: "static", versionId: project.versionId, origins: [SITE] },
    }),
    project.projectId,
    deps,
    ENV,
  );
  return { response, body: (await response.json()) as EmbedView & { runId?: string } };
}

async function view(owner: Guest, deps: TestDeps, embedId: string): Promise<EmbedView> {
  const response = await handleGetEmbed(
    request(`/api/studio/embeds/${embedId}`, owner),
    embedId,
    deps,
    ENV,
  );
  expect(response.status).toBe(200);
  return (await response.json()) as EmbedView;
}

describe("embed API", () => {
  it("answers 404 on every route while STUDIO.embeds is off", async () => {
    const owner = await guest();
    const deps = apiDeps();
    const id = randomUUID();
    for (const response of [
      await handleCreateEmbed(request("/x", owner, { body: {} }), id, deps, OFF),
      await handleListEmbeds(request("/x", owner), id, deps, OFF),
      await handleGetEmbed(request("/x", owner), id, deps, OFF),
      await handleUpdateEmbedOrigins(
        request("/x", owner, { method: "PATCH", body: { origins: [SITE] } }),
        id,
        deps,
        OFF,
      ),
      await handleRevokeEmbed(request("/x", owner, { method: "DELETE" }), id, deps, OFF),
      await handleEmbedDecision(
        request("/x", owner, { body: { decision: "approved" } }),
        id,
        deps,
        OFF,
      ),
    ]) {
      expect(response.status).toBe(404);
      expect((await errorOf(response)).code).toBe("not_available");
    }
    expect(deps.tasks).toEqual([]);
  });

  it("says embeds need a public address while STUDIO_PUBLIC_ORIGIN is unset", async () => {
    const owner = await guest();
    const project = await seedProject(owner);
    const deps = apiDeps();
    const unset = { ...STUDIO_ON };
    for (const body of [
      { kind: "static", versionId: project.versionId, origins: [SITE] },
      {
        kind: "deployment",
        deploymentUrl: "https://app.example.com/",
        origins: [SITE],
        confirm: true,
      },
    ]) {
      const response = await handleCreateEmbed(
        request(`/api/studio/projects/${project.projectId}/embeds`, owner, { body }),
        project.projectId,
        deps,
        unset,
      );
      expect(response.status).toBe(503);
      expect(await errorOf(response)).toEqual({
        code: "public_origin_unset",
        message: EMBED_COPY.originUnset,
      });
    }
    expect(deps.tasks).toEqual([]);
  });

  it("lets a fresh visitor workspace create a static embed: 202, pending, a studio-embed run and the exact snippet", async () => {
    const owner = await guest();
    const project = await seedProject(owner);
    const deps = apiDeps();
    const { response, body } = await createStatic(owner, deps, project);
    expect(response.status).toBe(202);
    const embed = EmbedSchema.parse(body.embed);
    expect(embed).toMatchObject({
      projectId: project.projectId,
      kind: "static",
      versionId: project.versionId,
      origins: [SITE],
      status: "pending",
      outputHash: null,
    });
    expect(body.status).toBe("pending");
    expect(body.snippet).toBe(
      `<script src="${PUBLIC_ORIGIN}/embed.js" data-embed="${embed.id}" async></script>`,
    );
    expect(body.snippet).toBe(embedSnippet(PUBLIC_ORIGIN, embed.id));
    expect(body.url).toBeNull();
    const [run] = await withTenant(app.db, owner.session.userId, (tx) =>
      tx
        .select()
        .from(runs)
        .where(eq(runs.id, body.runId ?? "")),
    );
    expect(run?.mission).toBe("studio-embed");
    expect(run?.input).toEqual({ embedId: embed.id, versionId: project.versionId });
    expect(deps.tasks).toHaveLength(1);
  });

  it("scans, waits for the owner's approval of the exact bytes, then serves them", async () => {
    const owner = await guest();
    const project = await seedProject(owner);
    const deps = apiDeps();
    const { body } = await createStatic(owner, deps, project);
    const embedId = body.embed.id;
    await drain(deps);

    const waiting = await view(owner, deps, embedId);
    expect(waiting.status).toBe("pending");
    expect(waiting.url).toBeNull();
    expect(waiting.activation?.error ?? null).toBeNull();
    expect(waiting.activation?.state).toBe("awaiting_approval");
    expect(waiting.activation?.scan?.verdict).toBe("publish");
    expect(waiting.activation?.approval).toMatchObject({
      consent: EMBED_COPY.consent,
      publicOrigin: PUBLIC_ORIGIN,
      origins: [SITE],
      versionId: project.versionId,
    });
    expect(waiting.activation?.approval?.paths).toContain("index.html");

    const decided = await handleEmbedDecision(
      request(`/api/studio/embeds/${embedId}/decision`, owner, {
        body: { decision: "approved" },
      }),
      embedId,
      deps,
      ENV,
    );
    expect(decided.status).toBe(200);
    expect(((await decided.json()) as EmbedView).activation?.state).toBe("activating");
    await drain(deps);

    const live = await view(owner, deps, embedId);
    expect(live.status).toBe("active");
    expect(live.embed.outputHash).toBe(waiting.activation?.approval?.outputHash);
    expect(live.url).toBe(`${PUBLIC_ORIGIN}/e/${embedId}/`);
    expect(live.activation?.state).toBe("active");
    const resolved = await embedStore(app, owner.session).resolvePublic(embedId);
    expect(resolved).toMatchObject({ embedId, kind: "static", origins: [SITE] });

    const again = await handleEmbedDecision(
      request(`/api/studio/embeds/${embedId}/decision`, owner, {
        body: { decision: "approved" },
      }),
      embedId,
      deps,
      ENV,
    );
    expect(again.status).toBe(409);
  });

  it("refuses an approval sent with an API token and leaves the approval with a person", async () => {
    const owner = await guest();
    const project = await seedProject(owner);
    const deps = apiDeps();
    const { body } = await createStatic(owner, deps, project);
    const embedId = body.embed.id;
    await drain(deps);
    const { token } = await createApiToken(app, owner.session, "ci");
    for (const site of [null, "same-origin", "cross-site"]) {
      const decided = await handleEmbedDecision(
        new Request(`${STUDIO_TEST_ORIGIN}/api/studio/embeds/${embedId}/decision`, {
          method: "POST",
          headers: {
            authorization: `Bearer ${token}`,
            origin: STUDIO_TEST_ORIGIN,
            "content-type": "application/json",
            ...(site === null ? {} : { "sec-fetch-site": site }),
          },
          body: JSON.stringify({ decision: "approved" }),
        }),
        embedId,
        deps,
        ENV,
      );
      expect(decided.status, String(site)).toBe(403);
      expect((await errorOf(decided)).code).toBe("not_authorised");
    }
    expect(deps.tasks).toEqual([]);
    const after = await view(owner, deps, embedId);
    expect(after.status).toBe("pending");
    expect(after.activation?.state).toBe("awaiting_approval");
    expect(await embedStore(app, owner.session).resolvePublic(embedId)).toBeNull();
  });

  it("updates an active embed to another version and keeps the old bytes live until the new ones pass", async () => {
    const owner = await guest();
    const project = await seedProject(owner);
    const deps = apiDeps({ guestLimiter: createRateLimiter({ limit: 50, windowMs: 3_600_000 }) });
    const { body } = await createStatic(owner, deps, project);
    const embedId = body.embed.id;
    await drain(deps);
    const approve = async () => {
      const decided = await handleEmbedDecision(
        request(`/api/studio/embeds/${embedId}/decision`, owner, {
          body: { decision: "approved" },
        }),
        embedId,
        deps,
        ENV,
      );
      expect(decided.status).toBe(200);
      await drain(deps);
    };
    await approve();
    const first = await view(owner, deps, embedId);
    expect(first.status).toBe("active");
    const firstHash = first.embed.outputHash;
    const served = async () => {
      const file = await embedStore(app, owner.session).readPublicFile(embedId, "index.html");
      return file === null ? "" : new TextDecoder().decode(file.bytes);
    };
    expect(await served()).toContain("dog-walking");
    const activate = (versionId: string) =>
      handleActivateEmbed(
        request(`/api/studio/embeds/${embedId}/activation`, owner, { body: { versionId } }),
        embedId,
        deps,
        ENV,
      );

    const blockedVersion = await seedVersion(owner, project.projectId, 1, "Type your card number");
    const blockedStart = await activate(blockedVersion);
    expect(blockedStart.status).toBe(202);
    const started = (await blockedStart.json()) as EmbedView & { runId?: string };
    expect(started.activation).toMatchObject({ versionId: blockedVersion, state: "scanning" });
    expect(started.runId).toBe(started.activation?.runId);
    await drain(deps);
    const afterBlock = await view(owner, deps, embedId);
    expect(afterBlock.status).toBe("active");
    expect(afterBlock.embed.versionId).toBe(project.versionId);
    expect(afterBlock.embed.outputHash).toBe(firstHash);
    expect(afterBlock.activation).toMatchObject({ versionId: blockedVersion, state: "blocked" });
    expect(await served()).toContain("dog-walking");
    expect((await embedStore(app, owner.session).resolvePublic(embedId))?.outputHash).toBe(
      firstHash,
    );

    const nextVersion = await seedVersion(owner, project.projectId, 2, "Walks across Leeds");
    expect((await activate(nextVersion)).status).toBe(202);
    await drain(deps);
    const waiting = await view(owner, deps, embedId);
    expect(waiting.status).toBe("active");
    expect(waiting.embed.outputHash).toBe(firstHash);
    expect(waiting.activation).toMatchObject({
      versionId: nextVersion,
      state: "awaiting_approval",
    });
    expect(await served()).toContain("dog-walking");
    await approve();
    const updated = await view(owner, deps, embedId);
    expect(updated.status).toBe("active");
    expect(updated.embed.versionId).toBe(nextVersion);
    expect(updated.embed.outputHash).toBe(waiting.activation?.approval?.outputHash);
    expect(updated.embed.outputHash).not.toBe(firstHash);
    expect(await served()).toContain("Walks across Leeds");

    const again = await activate(nextVersion);
    expect(again.status).toBe(409);
    expect((await errorOf(again)).code).toBe("unchanged");
  });

  it("refuses to update a deployment embed, a removed embed, or to a version of another project", async () => {
    const owner = await guest();
    const project = await seedProject(owner);
    const other = await seedProject(owner);
    const deps = apiDeps({ guestLimiter: createRateLimiter({ limit: 50, windowMs: 3_600_000 }) });
    const { body } = await createStatic(owner, deps, project);
    await drain(deps);
    const activate = (embedId: string, versionId: string, who: Guest = owner) =>
      handleActivateEmbed(
        request(`/api/studio/embeds/${embedId}/activation`, who, { body: { versionId } }),
        embedId,
        deps,
        ENV,
      );
    const foreign = await activate(body.embed.id, other.versionId);
    expect(foreign.status).toBe(404);
    expect((await errorOf(foreign)).message).toBe(EMBED_API_COPY.versionNotFound);
    const invalid = await handleActivateEmbed(
      request(`/api/studio/embeds/${body.embed.id}/activation`, owner, {
        body: { versionId: "head" },
      }),
      body.embed.id,
      deps,
      ENV,
    );
    expect(invalid.status).toBe(422);
    const stranger = await activate(body.embed.id, project.versionId, await guest());
    expect(stranger.status).toBe(404);

    const deployment = await handleCreateEmbed(
      request(`/api/studio/projects/${project.projectId}/embeds`, owner, {
        body: {
          kind: "deployment",
          deploymentUrl: "https://app.example.com/",
          origins: [SITE],
          confirm: true,
        },
      }),
      project.projectId,
      deps,
      ENV,
      dns(),
    );
    const deployed = (await deployment.json()) as EmbedView;
    const notStatic = await activate(deployed.embed.id, project.versionId);
    expect(notStatic.status).toBe(422);
    expect((await errorOf(notStatic)).code).toBe("static_only");

    await handleRevokeEmbed(
      request(`/api/studio/embeds/${body.embed.id}`, owner, { method: "DELETE" }),
      body.embed.id,
      deps,
      ENV,
    );
    const removed = await activate(body.embed.id, project.versionId);
    expect(removed.status).toBe(409);
    expect((await errorOf(removed)).code).toBe("embed_revoked");

    const crossSite = await handleActivateEmbed(
      request(`/api/studio/embeds/${body.embed.id}/activation`, owner, {
        body: { versionId: project.versionId },
        site: "cross-site",
      }),
      body.embed.id,
      deps,
      ENV,
    );
    expect(crossSite.status).toBe(403);
    expect(deps.tasks).toEqual([]);
  });

  it("embeds a Vite build of a code project: scans its exact build, waits for approval, then serves it", async () => {
    const owner = await guest();
    const vite = await seedViteBuild(owner);
    const deps = apiDeps();
    const { response, body } = await createStatic(owner, deps, vite);
    expect(response.status).toBe(202);
    const embedId = body.embed.id;
    await drain(deps);
    const waiting = await view(owner, deps, embedId);
    expect(waiting.activation?.state).toBe("awaiting_approval");
    expect(waiting.activation?.approval).toMatchObject({
      outputHash: vite.buildHash,
      paths: ["assets/app.js", "index.html"],
    });
    const decided = await handleEmbedDecision(
      request(`/api/studio/embeds/${embedId}/decision`, owner, {
        body: { decision: "approved" },
      }),
      embedId,
      deps,
      ENV,
    );
    expect(decided.status).toBe(200);
    await drain(deps);
    const live = await view(owner, deps, embedId);
    expect(live.status).toBe("active");
    expect(live.embed.outputHash).toBe(vite.buildHash);
    const served = await embedStore(app, owner.session).readPublicFile(embedId, "assets/app.js");
    expect(new TextDecoder().decode(served?.bytes)).toContain("Todos");
  });

  it("keeps the embed pending when the owner declines", async () => {
    const owner = await guest();
    const project = await seedProject(owner);
    const deps = apiDeps();
    const { body } = await createStatic(owner, deps, project);
    await drain(deps);
    const declined = await handleEmbedDecision(
      request(`/api/studio/embeds/${body.embed.id}/decision`, owner, {
        body: { decision: "rejected", reason: "Not yet" },
      }),
      body.embed.id,
      deps,
      ENV,
    );
    expect(declined.status).toBe(200);
    await drain(deps);
    const after = await view(owner, deps, body.embed.id);
    expect(after.status).toBe("pending");
    expect(after.activation?.state).toBe("declined");
    expect(await embedStore(app, owner.session).resolvePublic(body.embed.id)).toBeNull();
  });

  it("creates a deployment embed as active only after the owner confirms, checking the address", async () => {
    const owner = await guest();
    const project = await seedProject(owner);
    const deps = apiDeps();
    const route = `/api/studio/projects/${project.projectId}/embeds`;
    const base = {
      kind: "deployment",
      deploymentUrl: "https://app.example.com/widget",
      origins: [SITE],
    };
    const lookups = dns();
    const unconfirmed = await handleCreateEmbed(
      request(route, owner, { body: base }),
      project.projectId,
      deps,
      ENV,
      lookups,
    );
    expect(unconfirmed.status).toBe(422);
    expect((await errorOf(unconfirmed)).issues?.join(" ")).toContain("confirm");
    expect(lookups.asked).toEqual([]);

    const created = await handleCreateEmbed(
      request(route, owner, { body: { ...base, confirm: true } }),
      project.projectId,
      deps,
      ENV,
      lookups,
    );
    expect(created.status).toBe(201);
    const body = (await created.json()) as EmbedView;
    expect(lookups.asked).toEqual(["app.example.com"]);
    expect(body.status).toBe("active");
    expect(body.embed).toMatchObject({
      kind: "deployment",
      deploymentUrl: "https://app.example.com/widget",
      versionId: null,
      outputHash: null,
    });
    expect(body.url).toBe("https://app.example.com/widget");
    expect(body.snippet).toBe(embedSnippet(PUBLIC_ORIGIN, body.embed.id));
    expect(deps.tasks).toEqual([]);

    const privateHost = await handleCreateEmbed(
      request(route, owner, { body: { ...base, confirm: true } }),
      project.projectId,
      deps,
      ENV,
      dns({ "app.example.com": ["10.0.0.1"] }),
    );
    expect(privateHost.status).toBe(422);
    expect((await errorOf(privateHost)).code).toBe("deployment_url_private");
  });

  it("refuses a sixth live embed on one project", async () => {
    const owner = await guest();
    const project = await seedProject(owner);
    const deps = apiDeps({ guestLimiter: createRateLimiter({ limit: 50, windowMs: 3_600_000 }) });
    const route = `/api/studio/projects/${project.projectId}/embeds`;
    const body = {
      kind: "deployment",
      deploymentUrl: "https://app.example.com/",
      origins: [SITE],
      confirm: true,
    };
    for (let count = 0; count < EMBED_LIMITS.maxPerProject; count += 1) {
      const created = await handleCreateEmbed(
        request(route, owner, { body }),
        project.projectId,
        deps,
        ENV,
        dns(),
      );
      expect(created.status).toBe(201);
    }
    const sixth = await handleCreateEmbed(
      request(route, owner, { body }),
      project.projectId,
      deps,
      ENV,
      dns(),
    );
    expect(sixth.status).toBe(429);
    expect((await errorOf(sixth)).code).toBe("embed_limit");
    const listed = await handleListEmbeds(request(route, owner), project.projectId, deps, ENV);
    const list = (await listed.json()) as { embeds: EmbedView[] };
    expect(list.embeds).toHaveLength(EMBED_LIMITS.maxPerProject);
    for (const entry of list.embeds)
      expect(entry.snippet).toBe(embedSnippet(PUBLIC_ORIGIN, entry.embed.id));
  });

  it("updates the origin list and names the field when it is invalid", async () => {
    const owner = await guest();
    const project = await seedProject(owner);
    const deps = apiDeps();
    const { body } = await createStatic(owner, deps, project);
    const route = `/api/studio/embeds/${body.embed.id}`;
    const eleven = Array.from(
      { length: 11 },
      (_, index) => `https://site${String(index)}.example.com`,
    );
    const tooMany = await handleUpdateEmbedOrigins(
      request(route, owner, { method: "PATCH", body: { origins: eleven } }),
      body.embed.id,
      deps,
      ENV,
    );
    expect(tooMany.status).toBe(422);
    const error = await errorOf(tooMany);
    expect(error.code).toBe("invalid_request");
    expect(error.issues?.some((issue) => issue.startsWith("origins"))).toBe(true);
    const wildcard = await handleUpdateEmbedOrigins(
      request(route, owner, { method: "PATCH", body: { origins: ["https://*.example.com"] } }),
      body.embed.id,
      deps,
      ENV,
    );
    expect(wildcard.status).toBe(422);
    expect((await errorOf(wildcard)).issues?.join(" ")).toContain("origins.0");
    const updated = await handleUpdateEmbedOrigins(
      request(route, owner, {
        method: "PATCH",
        body: { origins: ["https://Blog.Example.com/", SITE] },
      }),
      body.embed.id,
      deps,
      ENV,
    );
    expect(updated.status).toBe(200);
    expect(((await updated.json()) as EmbedView).embed.origins).toEqual([
      "https://blog.example.com",
      SITE,
    ]);
  });

  it("revokes once, records studio.embed.revoked, and answers a second DELETE with 200", async () => {
    const owner = await guest();
    const project = await seedProject(owner);
    const deps = apiDeps();
    const { body } = await createStatic(owner, deps, project);
    const embedId = body.embed.id;
    const route = `/api/studio/embeds/${embedId}`;
    const first = await handleRevokeEmbed(
      request(route, owner, { method: "DELETE" }),
      embedId,
      deps,
      ENV,
    );
    expect(first.status).toBe(200);
    expect(((await first.json()) as EmbedView).status).toBe("revoked");
    const revokedRuns = await withTenant(app.db, owner.session.userId, (tx) =>
      tx
        .select({ id: runs.id, input: runs.input, status: runs.status })
        .from(runs)
        .where(
          and(eq(runs.mission, "studio-embed"), eq(runs.workspaceId, owner.session.workspaceId)),
        ),
    );
    const revocations = [];
    for (const run of revokedRuns) {
      const events = await readAllEvents(app, owner.session.userId, run.id);
      revocations.push(...events.filter((event) => event.type === "studio.embed.revoked"));
    }
    expect(revocations.map((event) => event.payload)).toEqual([{ embedId }]);
    const second = await handleRevokeEmbed(
      request(route, owner, { method: "DELETE" }),
      embedId,
      deps,
      { ...STUDIO_ON },
    );
    expect(second.status).toBe(200);
    expect(((await second.json()) as EmbedView).status).toBe("revoked");
    const count = (
      await Promise.all(
        (
          await withTenant(app.db, owner.session.userId, (tx) =>
            tx.select({ id: runs.id }).from(runs).where(eq(runs.mission, "studio-embed")),
          )
        ).map((run) => readAllEvents(app, owner.session.userId, run.id)),
      )
    )
      .flat()
      .filter((event) => event.type === "studio.embed.revoked").length;
    expect(count).toBe(1);
    const stale = await handleUpdateEmbedOrigins(
      request(route, owner, { method: "PATCH", body: { origins: [SITE] } }),
      embedId,
      deps,
      ENV,
    );
    expect(stale.status).toBe(409);
  });

  it("refuses browser writes that are not same-origin", async () => {
    const owner = await guest();
    const project = await seedProject(owner);
    const deps = apiDeps();
    const id = randomUUID();
    for (const site of [null, "cross-site", "same-site", "none"]) {
      for (const response of [
        await handleCreateEmbed(
          request(`/api/studio/projects/${project.projectId}/embeds`, owner, {
            body: { kind: "static", versionId: project.versionId, origins: [SITE] },
            site,
          }),
          project.projectId,
          deps,
          ENV,
        ),
        await handleUpdateEmbedOrigins(
          request(`/api/studio/embeds/${id}`, owner, {
            method: "PATCH",
            body: { origins: [SITE] },
            site,
          }),
          id,
          deps,
          ENV,
        ),
        await handleRevokeEmbed(
          request(`/api/studio/embeds/${id}`, owner, { method: "DELETE", site }),
          id,
          deps,
          ENV,
        ),
        await handleEmbedDecision(
          request(`/api/studio/embeds/${id}/decision`, owner, {
            body: { decision: "approved" },
            site,
          }),
          id,
          deps,
          ENV,
        ),
      ]) {
        expect(response.status, String(site)).toBe(403);
        expect((await errorOf(response)).code).toBe("forbidden_origin");
      }
    }
    expect(deps.tasks).toEqual([]);
  });

  it("shows another workspace's embed to nobody else", async () => {
    const owner = await guest();
    const stranger = await guest();
    const project = await seedProject(owner);
    const deps = apiDeps();
    const { body } = await createStatic(owner, deps, project);
    const embed: Embed = body.embed;
    const get = await handleGetEmbed(
      request(`/api/studio/embeds/${embed.id}`, stranger),
      embed.id,
      deps,
      ENV,
    );
    expect(get.status).toBe(404);
    const revoke = await handleRevokeEmbed(
      request(`/api/studio/embeds/${embed.id}`, stranger, { method: "DELETE" }),
      embed.id,
      deps,
      ENV,
    );
    expect(revoke.status).toBe(404);
    const list = await handleListEmbeds(
      request(`/api/studio/projects/${project.projectId}/embeds`, stranger),
      project.projectId,
      deps,
      ENV,
    );
    expect(((await list.json()) as { embeds: unknown[] }).embeds).toEqual([]);
    const create = await handleCreateEmbed(
      request(`/api/studio/projects/${project.projectId}/embeds`, stranger, {
        body: { kind: "static", versionId: project.versionId, origins: [SITE] },
      }),
      project.projectId,
      deps,
      ENV,
    );
    expect(create.status).toBe(404);
    expect((await view(owner, deps, embed.id)).status).toBe("pending");
  });
});
