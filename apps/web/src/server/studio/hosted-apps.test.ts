import { randomUUID } from "node:crypto";

import { runs, withTenant } from "@delegate/db";
import { hostedClaimSecret, resolveHostedApp } from "@delegate/db/hosted-apps";
import { readAppAnalytics } from "@delegate/db/studio-data";
import { saveProjectSettings } from "@delegate/db/studio-settings";
import { transferSignature } from "@delegate/runtime/server";
import { HostedAppStateSchema } from "@delegate/studio";
import { embedOutputHash, sha256Hex } from "@delegate/studio/node";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";

import { handleDeleteData } from "../data/delete";
import { type AppDatabase, createPgliteAppDatabase } from "../db";
import { secretBoxFromEnv } from "../secrets";
import { resolveGuest, signSession, type GuestSession } from "../session";
import { handleBeacon } from "./analytics";
import { codeProjectStore } from "./code-store";
import { handleHostingTransferHook, handleReportHostedApp } from "./hosted-apps";
import { autoDeployAfterRun, handleProjectHosting, type HostingDeps } from "./hosting";
import { STUDIO_ON, STUDIO_TEST_ORIGIN, STUDIO_TEST_SECRET, studioTestDeps } from "./testing";

const HOSTING_TOKEN = `hosting_${"b2".repeat(14)}`;
const ENV = {
  ...STUDIO_ON,
  DELEGATE_ENCRYPTION_KEY: "ab".repeat(32),
  DELEGATE_HOSTING_TOKEN: HOSTING_TOKEN,
  DELEGATE_HOSTING_TEAM_ID: "team_hosting",
  VERCEL_PROJECT_PRODUCTION_URL: "trydelegate.app",
};
const INSTANT = { sleep: () => Promise.resolve(), now: () => 0, pollMs: 1, timeoutMs: 10 };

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
  ip: string;
}

let guests = 0;

async function guest(): Promise<Guest> {
  const { session } = await resolveGuest(app, undefined, STUDIO_TEST_SECRET);
  guests += 1;
  return {
    session,
    cookie: `delegate_session=${signSession(session, STUDIO_TEST_SECRET)}`,
    ip: `198.51.100.${String(guests)}`,
  };
}

interface Recorded {
  method: string;
  url: URL;
  body: string | null;
}

function hostingFake(options: { taken?: readonly string[] } = {}) {
  const requests: Recorded[] = [];
  let projects = 0;
  let deployments = 0;
  const live = new Map<string, string>();
  const fetchImpl: typeof fetch = (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input.toString());
    const method = init?.method ?? "GET";
    requests.push({ method, url, body: typeof init?.body === "string" ? init.body : null });
    const path = url.pathname;
    const reply = (body: unknown, status = 200) => Promise.resolve(Response.json(body, { status }));
    const missing = () => reply({ error: { code: "not_found", message: "Not found" } }, 404);
    const project = /^\/v9\/projects\/([^/]+)$/.exec(path)?.[1];
    if (method === "GET" && project !== undefined) {
      const name = decodeURIComponent(project);
      if (options.taken?.includes(name)) return reply({ id: `prj_${name}`, name });
      return live.has(name) ? reply({ id: name, name: live.get(name) }) : missing();
    }
    if (method === "POST" && path === "/v11/projects") {
      projects += 1;
      const { name } = z
        .object({ name: z.string() })
        .parse(JSON.parse(typeof init?.body === "string" ? init.body : "{}"));
      const id = `prj_h${String(projects)}`;
      live.set(id, name);
      return reply({ id, name });
    }
    if (method === "DELETE" && project !== undefined) {
      live.delete(decodeURIComponent(project));
      return Promise.resolve(new Response(null, { status: 204 }));
    }
    if (method === "POST" && /^\/v10\/projects\/[^/]+\/domains$/.test(path)) {
      const { name } = z
        .object({ name: z.string() })
        .parse(JSON.parse(typeof init?.body === "string" ? init.body : "{}"));
      return reply({ name, apexName: "vercel.app", verified: true });
    }
    const domains = /^\/v9\/projects\/([^/]+)\/domains$/.exec(path)?.[1];
    if (method === "GET" && domains !== undefined)
      return reply({
        domains: [
          {
            name: `${live.get(domains) ?? "x"}.vercel.app`,
            apexName: "vercel.app",
            verified: true,
          },
        ],
      });
    if (method === "DELETE" && path.includes("/domains/"))
      return Promise.resolve(new Response(null, { status: 204 }));
    if (method === "GET" && /^\/v10\/projects\/[^/]+\/env$/.test(path))
      return reply({ envs: [{ id: "env_old", key: "STRIPE_SECRET_KEY" }] });
    if (method === "DELETE" && /^\/v9\/projects\/[^/]+\/env\/[^/]+$/.test(path))
      return Promise.resolve(new Response(null, { status: 204 }));
    if (method === "POST" && path === "/v2/files") return reply({});
    if (method === "POST" && path === "/v13/deployments") {
      deployments += 1;
      return reply({
        id: `dpl_${String(deployments)}`,
        url: `x-${String(deployments)}.vercel.app`,
        readyState: "BUILDING",
      });
    }
    const deployment = /^\/v13\/deployments\/([^/]+)$/.exec(path)?.[1];
    if (method === "GET" && deployment !== undefined)
      return reply({ id: deployment, url: "x.vercel.app", readyState: "READY" });
    if (method === "POST" && /^\/v10\/projects\/[^/]+\/promote\/[^/]+$/.test(path))
      return Promise.resolve(new Response(null, { status: 201 }));
    if (method === "POST" && /^\/projects\/[^/]+\/transfer-request$/.test(path))
      return reply({ code: "f99cc49a-602e-4786-a748-762dfb205880" });
    return missing();
  };
  return { requests, fetchImpl };
}

function deps(fetchImpl: typeof fetch, env: Record<string, string | undefined> = ENV): HostingDeps {
  return {
    api: studioTestDeps(app),
    env,
    projectEnv: () => Promise.resolve({ DELEGATE_DATA_URL: "https://trydelegate.app/api/data/p" }),
    fetchImpl,
    hostedWaits: INSTANT,
    nameSuffix: () => "ab12",
  };
}

function request(
  owner: Guest,
  path: string,
  init: { method?: string; body?: unknown; ip?: string } = {},
): Request {
  return new Request(`${STUDIO_TEST_ORIGIN}${path}`, {
    method: init.method ?? "GET",
    headers: {
      origin: STUDIO_TEST_ORIGIN,
      host: "localhost:3000",
      cookie: owner.cookie,
      "content-type": "application/json",
      "x-forwarded-for": init.ip ?? owner.ip,
    },
    ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
  });
}

function build(html: string) {
  return [
    { path: "index.html", mediaType: "text/html; charset=utf-8", text: html },
    { path: "assets/app.js", mediaType: "text/javascript; charset=utf-8", text: "console.log(1);" },
  ].map((entry) => {
    const bytes = new TextEncoder().encode(entry.text);
    return { path: entry.path, mediaType: entry.mediaType, bytes, sha256: sha256Hex(bytes) };
  });
}

const PAGE =
  '<!doctype html><html><head><title>Todos</title></head><body><h1>Todos</h1><script type="module" src="/assets/app.js"></script></body></html>';

async function commit(
  owner: Guest,
  projectId: string,
  parentVersionId: string | null,
  html: string,
) {
  const store = codeProjectStore(app, owner.session);
  const [run] = await withTenant(app.db, owner.session.userId, (tx) =>
    tx
      .insert(runs)
      .values({ workspaceId: owner.session.workspaceId, mission: "studio-code", input: {} })
      .returning({ id: runs.id }),
  );
  const files = build(html);
  const buildHash = embedOutputHash(files);
  const source = `export const x = ${String(Math.random())};\n`;
  const committed = await store.commitVersion({
    id: randomUUID(),
    projectId,
    parentVersionId,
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
  const put = await store.putBuild({ projectId, versionId: committed.value.id, buildHash, files });
  if (!put.ok) throw new Error(put.refusal);
  return committed.value.id;
}

async function seed(owner: Guest, html = PAGE, name = "Todos") {
  const projectId = randomUUID();
  const created = await codeProjectStore(app, owner.session).createProject({
    id: projectId,
    name,
    templateId: "vite-react",
  });
  if (!created.ok) throw new Error(created.refusal);
  const versionId = await commit(owner, projectId, null, html);
  return { projectId, versionId };
}

const HostedStateSchema = z.object({
  available: z.boolean(),
  app: z
    .object({ id: z.string(), name: z.string(), status: z.string(), url: z.string().nullable() })
    .nullable(),
  deploys: z.array(z.object({ trigger: z.string(), status: z.string(), versionId: z.string() })),
});

function host(
  owner: Guest,
  projectId: string,
  hosting: HostingDeps,
  init: { method?: string; rest?: string[]; ip?: string; body?: unknown } = {},
) {
  const rest = ["host", ...(init.rest ?? [])];
  return handleProjectHosting(
    request(owner, `/api/studio/hosting/code/${projectId}/${rest.join("/")}`, {
      method: init.method ?? "POST",
      ...(init.ip === undefined ? {} : { ip: init.ip }),
      ...(init.body === undefined ? {} : { body: init.body }),
    }),
    hosting,
    { tier: "code", id: projectId, rest },
  );
}

async function state(owner: Guest, projectId: string, hosting: HostingDeps) {
  return HostedStateSchema.parse(
    await (await host(owner, projectId, hosting, { method: "GET" })).json(),
  );
}

describe("one-click hosting", () => {
  it("scans, names the project dlg- with a suffix on conflict, sends no project secrets, uploads, goes live and stores the URL", async () => {
    const owner = await guest();
    const fake = hostingFake({ taken: ["dlg-todos"] });
    const hosting = deps(fake.fetchImpl);
    const { projectId, versionId } = await seed(owner);
    const response = await host(owner, projectId, hosting);
    expect(response.status).toBe(201);
    const body = HostedStateSchema.parse(await response.json());
    expect(body.app).toMatchObject({
      name: "dlg-todos-ab12",
      status: "live",
      url: "https://dlg-todos-ab12.vercel.app",
    });
    expect(body.deploys).toEqual([
      expect.objectContaining({ trigger: "host", status: "ready", versionId }),
    ]);
    const paths = fake.requests.map((entry) => `${entry.method} ${entry.url.pathname}`);
    expect(paths).toContain("POST /v11/projects");
    expect(paths).toContain("POST /v10/projects/prj_h1/domains");
    expect(paths).toContain("GET /v10/projects/prj_h1/env");
    expect(paths).toContain("DELETE /v9/projects/prj_h1/env/env_old");
    expect(paths.some((path) => path.startsWith("POST") && path.endsWith("/env"))).toBe(false);
    expect(paths.filter((path) => path === "POST /v2/files")).toHaveLength(7);
    const deployment = fake.requests.find((entry) => entry.url.pathname === "/v13/deployments");
    const shipped = (
      JSON.parse(deployment?.body ?? "{}") as { files?: { file: string }[] }
    ).files?.map((entry) => entry.file);
    expect(shipped).toEqual(expect.arrayContaining(["sitemap.xml", "robots.txt"]));
    expect(
      fake.requests.every((entry) => entry.url.searchParams.get("teamId") === "team_hosting"),
    ).toBe(true);
    const created = fake.requests.find((entry) => entry.url.pathname === "/v11/projects");
    expect(JSON.parse(created?.body ?? "{}")).toMatchObject({ name: "dlg-todos-ab12" });
    const domain = fake.requests.find(
      (entry) => entry.url.pathname === "/v10/projects/prj_h1/domains",
    );
    expect(JSON.parse(domain?.body ?? "{}")).toEqual({ name: "dlg-todos-ab12.vercel.app" });
    const kept = await withTenant(app.db, owner.session.userId, (tx) =>
      tx.execute(sql`select expires_at from studio_code_projects where id = ${projectId}::uuid`),
    );
    expect(
      z.object({ rows: z.array(z.object({ expires_at: z.null() })) }).parse(kept).rows,
    ).toHaveLength(1);
    const again = await state(owner, projectId, hosting);
    expect(again.app?.url).toBe("https://dlg-todos-ab12.vercel.app");
  });

  it("blocks a brand-impersonation page before any Vercel call", async () => {
    const owner = await guest();
    const fake = hostingFake();
    const { projectId } = await seed(
      owner,
      "<!doctype html><html><head><title>Login</title></head><body><h1>PayPal account suspended</h1><p>Verify your PayPal account now to restore access.</p></body></html>",
      "Payments",
    );
    const response = await host(owner, projectId, deps(fake.fetchImpl));
    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({ error: { code: "scan_blocked" } });
    expect(fake.requests).toEqual([]);
  });

  it("says plainly that hosting is not set up when the token is missing", async () => {
    const owner = await guest();
    const fake = hostingFake();
    const { projectId } = await seed(owner);
    const env = { ...ENV, DELEGATE_HOSTING_TOKEN: undefined };
    const response = await host(owner, projectId, deps(fake.fetchImpl, env));
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({
      error: {
        code: "hosting_not_set_up",
        message: expect.stringContaining("isn't set up") as unknown,
      },
    });
    expect((await state(owner, projectId, deps(fake.fetchImpl, env))).available).toBe(false);
    expect(fake.requests).toEqual([]);
  });

  it("redeploys a new approved version automatically, exactly once", async () => {
    const owner = await guest();
    const fake = hostingFake();
    const hosting = deps(fake.fetchImpl);
    const { projectId, versionId } = await seed(owner);
    expect((await host(owner, projectId, hosting)).status).toBe(201);
    const next = await commit(
      owner,
      projectId,
      versionId,
      PAGE.replace("Todos</h1>", "Todos v2</h1>"),
    );
    const runtime = {
      env: ENV,
      projectEnv: hosting.projectEnv,
      fetchImpl: fake.fetchImpl,
      hostedWaits: INSTANT,
    };
    await autoDeployAfterRun(app, owner.session, "code", { projectId }, runtime);
    await autoDeployAfterRun(app, owner.session, "code", { projectId }, runtime);
    const after = await state(owner, projectId, hosting);
    expect(after.deploys.filter((deploy) => deploy.trigger === "auto")).toEqual([
      expect.objectContaining({ versionId: next, status: "ready" }),
    ]);
    expect(fake.requests.filter((entry) => entry.url.pathname === "/v13/deployments")).toHaveLength(
      2,
    );
  });

  it("rolls back to an earlier version and names the version each button deploys", async () => {
    const owner = await guest();
    const fake = hostingFake();
    const hosting = deps(fake.fetchImpl);
    const { projectId, versionId } = await seed(owner, PAGE, "Rollback shop");
    expect((await host(owner, projectId, hosting)).status).toBe(201);
    const next = await commit(
      owner,
      projectId,
      versionId,
      PAGE.replace("Todos</h1>", "Todos v2</h1>"),
    );
    const before = HostedAppStateSchema.parse(
      await (await host(owner, projectId, hosting, { method: "GET" })).json(),
    );
    expect(before.head).toMatchObject({ id: next, number: 1, approved: true });
    expect(before.app?.versionNumber).toBe(0);
    expect(before.address).toBe(before.app?.url);
    expect((await host(owner, projectId, hosting)).status).toBe(201);
    const rolled = await host(owner, projectId, hosting, { body: { versionId } });
    expect(rolled.status).toBe(201);
    const after = HostedAppStateSchema.parse(await rolled.json());
    expect(after.app).toMatchObject({ versionId, versionNumber: 0, status: "live" });
    const promoted = fake.requests.filter((entry) => entry.url.pathname.includes("/promote/"));
    expect(promoted.map((entry) => `${entry.method} ${entry.url.pathname}`)).toEqual([
      "POST /v10/projects/prj_h1/promote/dpl_1",
    ]);
    expect(fake.requests.filter((entry) => entry.url.pathname === "/v13/deployments")).toHaveLength(
      2,
    );
    expect(
      after.deploys.map((deploy) => `${deploy.trigger}:${String(deploy.versionNumber)}`),
    ).toEqual(["rollback:0", "manual:1", "host:0"]);
    await autoDeployAfterRun(
      app,
      owner.session,
      "code",
      { projectId },
      {
        env: ENV,
        projectEnv: hosting.projectEnv,
        fetchImpl: fake.fetchImpl,
        hostedWaits: INSTANT,
      },
    );
    expect((await state(owner, projectId, hosting)).deploys).toHaveLength(3);
    const stranger = await seed(await guest());
    expect(
      (await host(owner, projectId, hosting, { body: { versionId: stranger.versionId } })).status,
    ).toBe(404);
    expect((await host(owner, projectId, hosting, { body: { versionId: "v1" } })).status).toBe(400);
  });

  it("counts page views and errors from the hosted app's own origin only, with analytics on", async () => {
    const owner = await guest();
    const fake = hostingFake();
    const hosting = deps(fake.fetchImpl);
    const { projectId } = await seed(owner, PAGE, "Beacon shop");
    expect((await host(owner, projectId, hosting)).status).toBe(201);
    const html = fake.requests.find(
      (entry) => entry.method === "POST" && entry.url.pathname === "/v13/deployments",
    );
    expect(html?.body).toContain("_delegate/beacon.js");
    const live = await state(owner, projectId, hosting);
    const origin = live.app?.url ?? "";
    const beacon = (from: string, body: unknown) =>
      handleBeacon(
        new Request(`${STUDIO_TEST_ORIGIN}/api/analytics/v1/${projectId}`, {
          method: "POST",
          headers: {
            origin: from,
            "content-type": "text/plain",
            "user-agent": "Mozilla/5.0",
            "x-forwarded-for": owner.ip,
          },
          body: JSON.stringify(body),
        }),
        projectId,
        { app: () => Promise.resolve(app) },
      );
    expect((await beacon(origin, { source: "hosted", path: "/" })).status).toBe(204);
    const tenant = { userId: owner.session.userId, workspaceId: owner.session.workspaceId };
    await saveProjectSettings(app.db, tenant, projectId, { analytics: true });
    expect((await beacon(origin, { source: "hosted", path: "/pricing?ref=x" })).status).toBe(204);
    expect(
      (await beacon(origin, { source: "hosted", path: "/pricing", error: "boom" })).status,
    ).toBe(204);
    expect(
      (await beacon("https://elsewhere.example", { source: "hosted", path: "/" })).status,
    ).toBe(204);
    expect((await beacon(origin, { source: "hosted" })).status).toBe(400);
    const report = await readAppAnalytics(app.db, owner.session, projectId);
    expect(report?.pages).toEqual([{ path: "/pricing", views: 1 }]);
    expect(report?.days.at(-1)).toMatchObject({ views: 1, visitors: 1, errors: 1 });
    expect(report?.errors).toEqual([expect.objectContaining({ message: "boom", count: 1 })]);
  });

  it("refuses at the per-address cap before creating a Vercel project", async () => {
    const fake = hostingFake();
    const hosting = deps(fake.fetchImpl);
    const ip = "203.0.113.77";
    for (let index = 0; index < 5; index += 1) {
      const owner = await guest();
      const { projectId } = await seed(owner, PAGE, `Cap ${String(index)}`);
      expect((await host(owner, projectId, hosting, { ip })).status).toBe(201);
    }
    const owner = await guest();
    const { projectId } = await seed(owner, PAGE, "Cap six");
    const before = fake.requests.filter((entry) => entry.url.pathname === "/v11/projects").length;
    const refused = await host(owner, projectId, hosting, { ip });
    expect(refused.status).toBe(429);
    expect(await refused.json()).toMatchObject({
      error: {
        code: "limit_reached",
        message: expect.stringContaining("5 hosted apps per address") as unknown,
      },
    });
    expect(fake.requests.filter((entry) => entry.url.pathname === "/v11/projects")).toHaveLength(
      before,
    );
  });

  it("suspends after three distinct reporters and removes the alias through the API", async () => {
    const owner = await guest();
    const fake = hostingFake();
    const hosting = deps(fake.fetchImpl);
    const { projectId } = await seed(owner, PAGE, "Reported app");
    const hosted = HostedStateSchema.parse(await (await host(owner, projectId, hosting)).json());
    const appId = hosted.app?.id ?? "";
    const report = (ip: string) =>
      handleReportHostedApp(
        new Request(`${STUDIO_TEST_ORIGIN}/api/hosted/${appId}/report`, {
          method: "POST",
          headers: {
            origin: STUDIO_TEST_ORIGIN,
            host: "localhost:3000",
            "content-type": "application/json",
            "x-forwarded-for": ip,
          },
          body: JSON.stringify({ reason: "phishing" }),
        }),
        appId,
        { api: hosting.api, env: ENV, fetchImpl: fake.fetchImpl },
      );
    expect(await (await report("192.0.2.1")).json()).toMatchObject({ suspended: false });
    expect(await (await report("192.0.2.2")).json()).toMatchObject({ suspended: false });
    expect(await (await report("192.0.2.3")).json()).toMatchObject({
      suspended: true,
      offline: true,
    });
    const removed = fake.requests.filter(
      (entry) => entry.method === "DELETE" && entry.url.pathname.includes("/domains/"),
    );
    expect(removed.map((entry) => entry.url.pathname)).toEqual([
      expect.stringContaining("/domains/dlg-reported-app.vercel.app"),
    ]);
    expect((await state(owner, projectId, hosting)).app?.status).toBe("suspended");
    expect((await host(owner, projectId, hosting)).status).toBe(403);
  });

  it("issues a claim link once and marks the app claimed only on a validly signed callback", async () => {
    const owner = await guest();
    const fake = hostingFake();
    const hosting = deps(fake.fetchImpl);
    const { projectId } = await seed(owner, PAGE, "Claimable");
    const hosted = HostedStateSchema.parse(await (await host(owner, projectId, hosting)).json());
    const appId = hosted.app?.id ?? "";
    const claim = await host(owner, projectId, hosting, { rest: ["claim"] });
    expect(claim.status).toBe(200);
    const issued = z
      .object({ claimUrl: z.string(), expiresAt: z.string() })
      .parse(await claim.json());
    expect(issued.claimUrl).toBe(
      `https://vercel.com/claim-deployment?code=f99cc49a-602e-4786-a748-762dfb205880&returnUrl=${encodeURIComponent(`https://trydelegate.app/studio/${projectId}`)}`,
    );
    const transfer = fake.requests.find((entry) =>
      entry.url.pathname.endsWith("/transfer-request"),
    );
    const sent = z
      .object({ callbackUrl: z.string(), callbackSecret: z.string() })
      .parse(JSON.parse(transfer?.body ?? "{}"));
    expect(sent.callbackUrl).toBe(
      `https://trydelegate.app/api/hooks/hosting/transfer?app=${appId}`,
    );
    const stored = await hostedClaimSecret(app.db, appId);
    expect(stored?.sealed).toBeDefined();
    expect(JSON.stringify(stored)).not.toContain(sent.callbackSecret);
    expect(JSON.stringify(stored)).not.toContain("f99cc49a");
    expect(secretBoxFromEnv(ENV)?.open(stored?.sealed ?? "", `hosted-claim:${appId}`)).toBe(
      sent.callbackSecret,
    );
    const payload = JSON.stringify({ type: "project.transferred", projectId: "prj_h1" });
    const hook = (signature: string) =>
      handleHostingTransferHook(
        new Request(`${STUDIO_TEST_ORIGIN}/api/hooks/hosting/transfer?app=${appId}`, {
          method: "POST",
          headers: { "content-type": "application/json", "x-vercel-signature": signature },
          body: payload,
        }),
        { api: hosting.api, env: ENV },
      );
    expect((await hook(transferSignature("wrong".repeat(13), payload))).status).toBe(401);
    expect((await state(owner, projectId, hosting)).app?.status).toBe("live");
    const accepted = await hook(transferSignature(sent.callbackSecret, payload));
    expect(accepted.status).toBe(200);
    expect(await accepted.json()).toMatchObject({ claimed: true });
    expect((await state(owner, projectId, hosting)).app?.status).toBe("claimed");
  });

  it("deletes the Vercel project when the owner deletes their data", async () => {
    const owner = await guest();
    const fake = hostingFake();
    const hosting = deps(fake.fetchImpl);
    const { projectId } = await seed(owner, PAGE, "Erased");
    const hosted = HostedStateSchema.parse(await (await host(owner, projectId, hosting)).json());
    const appId = hosted.app?.id ?? "";
    expect(hosted.app?.status).toBe("live");
    const created = fake.requests.find((entry) => entry.url.pathname === "/v11/projects");
    expect(created).toBeDefined();
    const response = await handleDeleteData(
      request(owner, "/api/data/delete", { method: "POST", body: { confirm: "delete my data" } }),
      { ...studioTestDeps(app), hosting: { env: ENV, fetchImpl: fake.fetchImpl } },
    );
    expect(response.status).toBe(200);
    const deleted = fake.requests.filter(
      (entry) => entry.method === "DELETE" && /^\/v9\/projects\/[^/]+$/.test(entry.url.pathname),
    );
    expect(deleted).toHaveLength(1);
    expect(await resolveHostedApp(app.db, appId)).toBeNull();
  });
});
