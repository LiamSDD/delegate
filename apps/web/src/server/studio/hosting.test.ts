import { randomUUID } from "node:crypto";

import { runs, withTenant } from "@delegate/db";
import { createDbProjectDataStore } from "@delegate/db/studio-data";
import { sql } from "drizzle-orm";
import { embedOutputHash, sha256Hex } from "@delegate/studio/node";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { type AppDatabase, createPgliteAppDatabase } from "../db";
import { resolveGuest, signSession, type GuestSession } from "../session";
import { codeProjectStore } from "./code-store";
import {
  autoDeployAfterRun,
  handleConnectHosting,
  handleDisconnectHosting,
  handleHostingSettings,
  handleProjectHosting,
  type HostingDeps,
} from "./hosting";
import { STUDIO_ON, STUDIO_TEST_ORIGIN, STUDIO_TEST_SECRET, studioTestDeps } from "./testing";

const TOKEN = `fixture_${"a1".repeat(14)}`;
const ENV = { ...STUDIO_ON, DELEGATE_ENCRYPTION_KEY: "ab".repeat(32) };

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

interface Recorded {
  method: string;
  url: URL;
  body: string | null;
}

function vercelFake() {
  const requests: Recorded[] = [];
  const fetchImpl: typeof fetch = (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input.toString());
    const method = init?.method ?? "GET";
    requests.push({ method, url, body: typeof init?.body === "string" ? init.body : null });
    const path = url.pathname;
    const reply = (body: unknown, status = 200) => Promise.resolve(Response.json(body, { status }));
    if (method === "GET" && path === "/v2/user")
      return reply({
        user: { id: "user_1", name: "Sam", username: "sam", defaultTeamId: "team_1" },
      });
    if (method === "GET" && path === "/v2/teams/team_1")
      return reply({ id: "team_1", name: "Sam's projects", slug: "sam" });
    if (method === "GET" && path.startsWith("/v9/projects/"))
      return reply({ error: { code: "not_found", message: "Project not found" } }, 404);
    if (method === "POST" && path === "/v11/projects") return reply({ id: "prj_1", name: "todos" });
    if (method === "POST" && path === "/v2/files") return reply({ urls: [] });
    if (method === "POST" && path === "/v13/deployments")
      return reply({ id: "dpl_1", url: "todos-abc.vercel.app", readyState: "BUILDING" });
    return reply({ error: { code: "not_found", message: "Not found" } }, 404);
  };
  return { requests, fetchImpl };
}

function hostingDeps(fetchImpl: typeof fetch): HostingDeps {
  return { api: studioTestDeps(app), env: ENV, projectEnv: () => Promise.resolve({}), fetchImpl };
}

function request(
  owner: Guest,
  path: string,
  init: { method?: string; body?: unknown } = {},
): Request {
  return new Request(`${STUDIO_TEST_ORIGIN}${path}`, {
    method: init.method ?? "GET",
    headers: {
      origin: STUDIO_TEST_ORIGIN,
      host: "localhost:3000",
      cookie: owner.cookie,
      "content-type": "application/json",
    },
    ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
  });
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
  const build = [
    {
      path: "index.html",
      mediaType: "text/html; charset=utf-8",
      text: "<!doctype html><p>Todos</p>",
    },
    { path: "assets/app.js", mediaType: "text/javascript; charset=utf-8", text: "console.log(1);" },
  ].map((entry) => {
    const bytes = new TextEncoder().encode(entry.text);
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
  return { projectId, versionId: committed.value.id };
}

describe("hosting API", () => {
  it("validates the token with Vercel, seals it at rest and never returns it", async () => {
    const owner = await guest();
    const fake = vercelFake();
    const deps = hostingDeps(fake.fetchImpl);
    const connected = await handleConnectHosting(
      request(owner, "/api/settings/hosting", { method: "PUT", body: { token: TOKEN } }),
      deps,
    );
    expect(connected.status).toBe(200);
    const body = await connected.text();
    expect(body).not.toContain(TOKEN);
    expect(JSON.parse(body)).toMatchObject({
      connection: {
        accountName: "Sam",
        username: "sam",
        teamId: "team_1",
        teamName: "Sam's projects",
      },
    });
    expect(fake.requests[0]).toMatchObject({ method: "GET" });
    expect(fake.requests[0]?.url.href).toBe("https://api.vercel.com/v2/user");
    const sealed = await withTenant(app.db, owner.session.userId, (tx) =>
      tx.execute(sql`select hosting_connection_secret(${owner.session.workspaceId}) as sealed`),
    );
    const stored = JSON.stringify(sealed);
    expect(stored).not.toContain(TOKEN);
    expect(stored.length).toBeGreaterThan(40);
    const settings = await (
      await handleHostingSettings(request(owner, "/api/settings/hosting"), deps)
    ).text();
    expect(settings).not.toContain(TOKEN);
    const { projectId } = await seedViteBuild(owner);
    const state = await handleProjectHosting(
      request(owner, `/api/studio/hosting/code/${projectId}`),
      deps,
      {
        tier: "code",
        id: projectId,
        rest: [],
      },
    );
    expect(await state.text()).not.toContain(TOKEN);
    const refused = await handleConnectHosting(
      request(owner, "/api/settings/hosting", { method: "PUT", body: { token: "short" } }),
      deps,
    );
    expect(refused.status).toBe(400);
    const gone = await handleDisconnectHosting(
      request(owner, "/api/settings/hosting", { method: "DELETE" }),
      deps,
    );
    expect(await gone.json()).toMatchObject({ connection: null });
  });

  it("auto-deploys a new approved version exactly once", async () => {
    const owner = await guest();
    const fake = vercelFake();
    const deps = hostingDeps(fake.fetchImpl);
    await handleConnectHosting(
      request(owner, "/api/settings/hosting", { method: "PUT", body: { token: TOKEN } }),
      deps,
    );
    const { projectId, versionId } = await seedViteBuild(owner);
    const switched = await handleProjectHosting(
      request(owner, `/api/studio/hosting/code/${projectId}`, {
        method: "PATCH",
        body: { autoDeploy: true },
      }),
      deps,
      { tier: "code", id: projectId, rest: [] },
    );
    expect(await switched.json()).toMatchObject({ target: { autoDeploy: true } });
    const runtime = { env: ENV, projectEnv: deps.projectEnv, fetchImpl: fake.fetchImpl };
    await autoDeployAfterRun(app, owner.session, "code", { projectId }, runtime);
    await autoDeployAfterRun(app, owner.session, "code", { projectId }, runtime);
    const state = (await (
      await handleProjectHosting(request(owner, `/api/studio/hosting/code/${projectId}`), deps, {
        tier: "code",
        id: projectId,
        rest: [],
      })
    ).json()) as {
      deploys: {
        trigger: string;
        versionId: string;
        status: string;
        deploymentId: string | null;
      }[];
    };
    expect(state.deploys).toHaveLength(1);
    expect(state.deploys[0]).toMatchObject({
      trigger: "auto",
      versionId,
      status: "building",
      deploymentId: "dpl_1",
    });
    expect(fake.requests.filter((entry) => entry.url.pathname === "/v13/deployments")).toHaveLength(
      1,
    );
    const uploads = fake.requests.filter((entry) => entry.url.pathname === "/v2/files");
    expect(uploads).toHaveLength(2);
    const deployment = fake.requests.find((entry) => entry.url.pathname === "/v13/deployments");
    expect(JSON.parse(deployment?.body ?? "{}")).toMatchObject({
      project: "prj_1",
      target: "production",
      files: expect.arrayContaining([expect.objectContaining({ file: "index.html" })]) as unknown,
    });
  });

  it("warns when a server app with a database has no data key saved for deploys", async () => {
    const owner = await guest();
    const projectId = randomUUID();
    const created = await codeProjectStore(app, owner.session).createProject({
      id: projectId,
      name: "Shop",
      templateId: "next-fullstack",
    });
    expect(created.ok).toBe(true);
    const fake = vercelFake();
    const stateWith = async (env: Record<string, string>) => {
      const deps = { ...hostingDeps(fake.fetchImpl), projectEnv: () => Promise.resolve(env) };
      const response = await handleProjectHosting(
        request(owner, `/api/studio/hosting/code/${projectId}`),
        deps,
        { tier: "code", id: projectId, rest: [] },
      );
      return (await response.json()) as { dataEnvMissing: boolean };
    };
    expect(await stateWith({})).toMatchObject({ dataEnvMissing: false });
    const table = await createDbProjectDataStore(app.db, {
      userId: owner.session.userId,
    }).createTable(projectId, { name: "orders", columns: [] });
    expect(table.ok).toBe(true);
    expect(await stateWith({})).toMatchObject({ dataEnvMissing: true });
    expect(
      await stateWith({
        DELEGATE_DATA_URL: `https://delegate.example/api/data/v1/${projectId}`,
        DELEGATE_DATA_KEY: `dpd_abcdefgh_${"k".repeat(32)}`,
      }),
    ).toMatchObject({ dataEnvMissing: false });
  });
});
