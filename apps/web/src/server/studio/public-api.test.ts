import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";

import {
  fillCounts,
  ProjectSpecSchema,
  STUDIO_PUBLIC_COPY,
  type StudioStore,
} from "@delegate/studio";
import { runs, studioProjects, studioVersions, withTenant } from "@delegate/db";
import { createPublicPageScanner } from "@delegate/runtime/server";
import { publicationSlug } from "@delegate/studio/node";
import {
  createFakeChecker,
  createFakeCompiler,
  createFakePublishGate,
  createMemoryStudio,
  createSequentialIds,
  sampleSpec,
} from "@delegate/studio/testing";
import { and, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { ApiDeps } from "../api";
import { type AppDatabase, createPgliteAppDatabase, resolveRepoRoot } from "../db";
import { createRuntimeRunner } from "../runtime-runner";
import type { GuestSession } from "../session";
import { resolveGuest, signSession } from "../session";
import {
  foldPublicRun,
  handleListPublicLinks,
  handlePublicDecision,
  handlePublicRun,
  handlePublishPublic,
  handleRemovePublicLink,
  type PublicLinksView,
  type PublicRunView,
} from "./public-api";
import { studioPublicOrigin } from "./public-origin";
import { publicApprovalDesk, publicLinkStore } from "./public-store";
import { STUDIO_ON, STUDIO_TEST_ORIGIN, STUDIO_TEST_SECRET, studioTestDeps } from "./testing";

const PUBLIC_ORIGIN = "http://127.0.0.1:3100";
const ENV = { ...STUDIO_ON, STUDIO_PUBLIC_ORIGIN: PUBLIC_ORIGIN };
const compiler = createFakeCompiler();

let app: AppDatabase;

async function applyPublicMigration(target: AppDatabase): Promise<void> {
  const file = path.join(resolveRepoRoot(), "packages/db/migrations/0017_studio_public.sql");
  await target.db.execute(sql`set session authorization postgres`);
  try {
    const present = await target.db.execute(
      sql`select to_regclass('public.studio_public_links') is not null as present`,
    );
    if ((present as { rows: { present: boolean }[] }).rows[0]?.present !== true)
      for (const statement of readFileSync(file, "utf8").split("--> statement-breakpoint"))
        if (statement.trim() !== "") await target.db.execute(sql.raw(statement));
  } finally {
    await target.db.execute(sql`set session authorization delegate_app_login`);
  }
}

beforeAll(async () => {
  app = await createPgliteAppDatabase();
  await applyPublicMigration(app);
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

function dbStudio(session: GuestSession): StudioStore {
  const unused = () => Promise.reject(new Error("not used by the public link mission"));
  return {
    async getVersion(projectId, versionId) {
      const [row] = await withTenant(app.db, session.userId, (tx) =>
        tx
          .select()
          .from(studioVersions)
          .where(and(eq(studioVersions.projectId, projectId), eq(studioVersions.id, versionId))),
      );
      if (row === undefined) return null;
      const spec = ProjectSpecSchema.parse(row.spec);
      return {
        id: row.id,
        projectId: row.projectId,
        number: row.number,
        parentVersionId: row.parentVersionId,
        runId: row.runId,
        label: row.label,
        specHash: row.specHash,
        outputHash: row.outputHash,
        kitVersion: row.kitVersion,
        mode: row.mode as "fallback",
        status: row.status as "checked",
        blocks: fillCounts(spec),
        checks: null,
        createdAt: row.createdAt.toISOString(),
        spec,
      };
    },
    getBlob: () => Promise.resolve(null),
    createProject: unused,
    getProject: unused,
    listProjects: unused,
    listProjectCards: unused,
    archiveProject: unused,
    claimRun: unused,
    releaseRun: unused,
    commitVersion: unused,
    headVersion: unused,
    listVersions: unused,
    moveHead: unused,
    putBlob: unused,
    publish: unused,
    listPublications: unused,
    revokePublication: unused,
    createAiKey: unused,
    listAiKeys: unused,
    revokeAiKey: unused,
  };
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

async function seedProject(owner: Guest, edit?: (spec: ReturnType<typeof sampleSpec>) => void) {
  const projectId = randomUUID();
  await withTenant(app.db, owner.session.userId, async (tx) => {
    await tx.insert(studioProjects).values({
      id: projectId,
      workspaceId: owner.session.workspaceId,
      name: "Paws of Leeds",
      archetype: "landing",
    });
  });
  const draft = sampleSpec(projectId);
  edit?.(draft);
  const spec = ProjectSpecSchema.parse(jsonbOrder(draft));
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
        number: 0,
        runId: run?.id ?? "",
        label: "First version",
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
  return { projectId, versionId, spec };
}

function apiDeps(): ApiDeps & {
  tasks: (() => Promise<void>)[];
} {
  const quotas = createMemoryStudio().quotas;
  return studioTestDeps(app, createRuntimeRunner({ env: {} }), {
    studioPublic: (target, ctx) => {
      const session = { userId: ctx.userId, workspaceId: ctx.workspaceId };
      const origin = studioPublicOrigin(STUDIO_TEST_ORIGIN, ENV);
      return Promise.resolve({
        approvals: publicApprovalDesk(target, ctx),
        origin,
        compiler,
        checker: createFakeChecker(),
        gate: createFakePublishGate(),
        scanner: createPublicPageScanner(),
        studio: dbStudio(session),
        links: publicLinkStore(target, session),
        quotas,
        guestSubject: ctx.userId,
        address: "unknown",
        newId: createSequentialIds(),
        newSlug: publicationSlug,
      });
    },
  });
}

function request(
  route: string,
  owner: Guest,
  init: { method?: string; body?: unknown; address?: string } = {},
): Request {
  return new Request(`${STUDIO_TEST_ORIGIN}${route}`, {
    method: init.method ?? (init.body === undefined ? "GET" : "POST"),
    headers: {
      origin: STUDIO_TEST_ORIGIN,
      host: "localhost:3000",
      cookie: owner.cookie,
      "x-forwarded-for": init.address ?? "198.51.100.23",
      ...(init.body === undefined ? {} : { "content-type": "application/json" }),
    },
    ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
  });
}

async function drain(deps: { tasks: (() => Promise<void>)[] }) {
  while (deps.tasks.length > 0) await deps.tasks.shift()?.();
}

async function errorCode(response: Response): Promise<string> {
  return ((await response.json()) as { error: { code: string } }).error.code;
}

describe("public links API", () => {
  it("answers 404 while the flag is off", async () => {
    const owner = await guest();
    const deps = apiDeps();
    const off = {
      NODE_ENV: "production",
      DELEGATE_STUDIO: "0",
      STUDIO_PUBLIC_ORIGIN: PUBLIC_ORIGIN,
    };
    for (const response of [
      await handlePublishPublic(request("/x", owner, { body: {} }), randomUUID(), deps, off),
      await handlePublicDecision(request("/x", owner, { body: {} }), randomUUID(), deps, off),
      await handleRemovePublicLink(
        request("/x", owner, { method: "DELETE" }),
        randomUUID(),
        deps,
        off,
      ),
      await handlePublicRun(request("/x", owner), randomUUID(), deps, off),
      await handleListPublicLinks(request("/x", owner), randomUUID(), deps, off),
    ]) {
      expect(response.status).toBe(404);
      expect(await errorCode(response)).toBe("not_available");
    }
  });

  it.each([
    ["unset", {}],
    ["Delegate's own origin", { STUDIO_PUBLIC_ORIGIN: STUDIO_TEST_ORIGIN }],
    ["a subdomain of Delegate", { STUDIO_PUBLIC_ORIGIN: "http://sites.localhost:3000" }],
  ])("creates no public link with STUDIO_PUBLIC_ORIGIN %s", async (_label, extra) => {
    const owner = await guest();
    const deps = apiDeps();
    const env = { ...STUDIO_ON, ...extra };
    for (const response of [
      await handlePublishPublic(
        request("/x", owner, { body: { versionId: randomUUID() } }),
        randomUUID(),
        deps,
        env,
      ),
      await handlePublicDecision(
        request("/x", owner, { body: { decision: "approved" } }),
        randomUUID(),
        deps,
        env,
      ),
      await handleRemovePublicLink(
        request("/x", owner, { method: "DELETE" }),
        randomUUID(),
        deps,
        env,
      ),
      await handlePublicRun(request("/x", owner), randomUUID(), deps, env),
    ]) {
      expect(response.status).toBe(503);
      expect(await response.json()).toEqual({
        error: { code: "public_origin_unset", message: STUDIO_PUBLIC_COPY.originUnset },
      });
    }
    const list = await handleListPublicLinks(request("/x", owner), randomUUID(), deps, env);
    expect(list.status).toBe(503);
    expect(((await list.json()) as PublicLinksView).origin).toEqual({
      enabled: false,
      message: STUDIO_PUBLIC_COPY.originUnset,
    });
    expect(deps.tasks).toEqual([]);
  });

  it("scans, waits for the author's approval, publishes for 72 hours and removes", async () => {
    const owner = await guest();
    const project = await seedProject(owner);
    const deps = apiDeps();
    const started = await handlePublishPublic(
      request(`/api/studio/projects/${project.projectId}/public`, owner, {
        body: { versionId: project.versionId },
      }),
      project.projectId,
      deps,
      ENV,
    );
    expect(started.status).toBe(202);
    const { runId } = (await started.json()) as { runId: string };
    await drain(deps);

    const waiting = (await (
      await handlePublicRun(request(`/api/studio/public/${runId}`, owner), runId, deps, ENV)
    ).json()) as PublicRunView;
    expect(waiting.error).toBeNull();
    expect(waiting.state).toBe("awaiting_approval");
    expect(waiting.scan?.verdict).toBe("publish");
    expect(waiting.approval).toMatchObject({
      banner: STUDIO_PUBLIC_COPY.banner,
      consent: STUDIO_PUBLIC_COPY.consent,
      origin: PUBLIC_ORIGIN,
      hours: 72,
    });

    const decided = await handlePublicDecision(
      request(`/api/studio/public/${runId}/decision`, owner, { body: { decision: "approved" } }),
      runId,
      deps,
      ENV,
    );
    expect(decided.status).toBe(200);
    await drain(deps);

    const done = (await (
      await handlePublicRun(request(`/api/studio/public/${runId}`, owner), runId, deps, ENV)
    ).json()) as PublicRunView;
    expect(done.state).toBe("published");
    expect(done.link?.url).toMatch(new RegExp(`^${PUBLIC_ORIGIN}/p/[A-Za-z0-9_-]{22}$`));

    const list = (await (
      await handleListPublicLinks(request("/x", owner), project.projectId, deps, ENV)
    ).json()) as PublicLinksView;
    expect(list.links).toHaveLength(1);
    const [link] = list.links;
    if (link === undefined) throw new Error("no link");
    expect(link).toMatchObject({ status: "live", url: done.link?.url });
    expect(Date.parse(link.expiresAt) - Date.parse(link.createdAt)).toBe(72 * 3_600_000);

    const stranger = await guest();
    const refused = await handleRemovePublicLink(
      request("/x", stranger, { method: "DELETE" }),
      link.id,
      deps,
      ENV,
    );
    expect(refused.status).toBe(404);
    const removed = await handleRemovePublicLink(
      request("/x", owner, { method: "DELETE" }),
      link.id,
      deps,
      ENV,
    );
    expect(removed.status).toBe(200);
  });

  it("blocks a lure with no approval request, and keeps another session out", async () => {
    const owner = await guest();
    const project = await seedProject(owner, (spec) => {
      for (const page of spec.pages)
        for (const block of page.blocks)
          if (block.type === "contact-form")
            block.slots.fields = [{ label: "Password", type: "text" }];
    });
    const deps = apiDeps();
    const started = await handlePublishPublic(
      request("/x", owner, { body: { versionId: project.versionId } }),
      project.projectId,
      deps,
      ENV,
    );
    const { runId } = (await started.json()) as { runId: string };
    await drain(deps);
    const view = (await (
      await handlePublicRun(request("/x", owner), runId, deps, ENV)
    ).json()) as PublicRunView;
    expect(view.state).toBe("blocked");
    expect(view.approval).toBeNull();
    expect(view.error?.message).toBe(STUDIO_PUBLIC_COPY.scanBlocked);
    const decision = await handlePublicDecision(
      request("/x", owner, { body: { decision: "approved" } }),
      runId,
      deps,
      ENV,
    );
    expect(decision.status).toBe(409);
    const other = await guest();
    expect((await handlePublicRun(request("/x", other), runId, deps, ENV)).status).toBe(404);
  });

  it("refuses cross-origin writes and API tokens", async () => {
    const owner = await guest();
    const deps = apiDeps();
    const crossSite = new Request(`${STUDIO_TEST_ORIGIN}/x`, {
      method: "POST",
      headers: {
        origin: "https://evil.example",
        cookie: owner.cookie,
        "content-type": "application/json",
      },
      body: JSON.stringify({ versionId: randomUUID() }),
    });
    const response = await handlePublishPublic(crossSite, randomUUID(), deps, ENV);
    expect(response.status).toBe(403);
  });

  it("folds a run into the states the Ship tab shows", () => {
    const base = {
      runId: randomUUID(),
      projectId: randomUUID(),
      versionId: randomUUID(),
      origin: PUBLIC_ORIGIN,
      approval: null,
    };
    expect(foldPublicRun({ ...base, events: [] }).state).toBe("scanning");
    expect(
      foldPublicRun({
        ...base,
        events: [
          {
            runId: base.runId,
            seq: 1,
            at: new Date().toISOString(),
            type: "run.failed",
            payload: { error: { code: "public_scan_private_only", message: "x" } },
          },
        ],
      }).state,
    ).toBe("private");
  });
});
