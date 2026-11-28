import { randomUUID } from "node:crypto";

import { runs, studioProjects, withTenant } from "@delegate/db";
import type { CodeTemplateId } from "@delegate/studio";
import { embedOutputHash, sha256Hex } from "@delegate/studio/node";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { type AppDatabase, createPgliteAppDatabase } from "../db";
import { resolveGuest, type GuestSession } from "../session";
import { codeProjectStore } from "./code-store";
import { codeEmbedKind, findCodeProjectPage } from "./code-project-page";
import { STUDIO_ON, STUDIO_TEST_SECRET } from "./testing";

let app: AppDatabase;

beforeAll(async () => {
  app = await createPgliteAppDatabase();
}, 120_000);

afterAll(async () => {
  await app.close();
});

const OFF = { NODE_ENV: "production", DELEGATE_STUDIO: "0" };

async function visitor(): Promise<GuestSession> {
  return (await resolveGuest(app, undefined, STUDIO_TEST_SECRET)).session;
}

async function codeProject(
  session: GuestSession,
  templateId: CodeTemplateId,
  status: "verified" | "failed",
) {
  const store = codeProjectStore(app, session);
  const projectId = randomUUID();
  const created = await store.createProject({ id: projectId, name: "Todos", templateId });
  if (!created.ok) throw new Error(created.refusal);
  const [run] = await withTenant(app.db, session.userId, (tx) =>
    tx
      .insert(runs)
      .values({ workspaceId: session.workspaceId, mission: "studio-code", input: {} })
      .returning({ id: runs.id }),
  );
  const content = "export const x = 1;\n";
  const html = new TextEncoder().encode("<!doctype html><title>Todos</title>");
  const build = [
    {
      path: "index.html",
      mediaType: "text/html; charset=utf-8",
      bytes: html,
      sha256: sha256Hex(html),
    },
  ];
  const committed = await store.commitVersion({
    id: randomUUID(),
    projectId,
    parentVersionId: null,
    runId: run?.id ?? "",
    templateId,
    templateVersion: "1.0.0",
    files: [
      {
        path: "src/x.ts",
        content,
        sha256: sha256Hex(content),
        bytes: content.length,
        source: "model",
      },
    ],
    status,
    buildHash: status === "verified" ? embedOutputHash(build) : null,
  });
  if (!committed.ok) throw new Error(committed.refusal);
  return { projectId, versionId: committed.value.id };
}

describe("the code project page", () => {
  it("embeds a Vite build statically and a server build from its own deployment", () => {
    expect(codeEmbedKind("vite-react")).toBe("static");
    expect(codeEmbedKind("next-app")).toBe("deployment");
    expect(codeEmbedKind("next-fullstack")).toBe("deployment");
  });

  it("finds a built Vite project and pins its head for a static embed", async () => {
    const session = await visitor();
    const built = await codeProject(session, "vite-react", "verified");
    const page = await findCodeProjectPage(app, session, built.projectId, STUDIO_ON);
    expect(page).toMatchObject({
      project: { id: built.projectId, templateId: "vite-react", name: "Todos" },
      head: { id: built.versionId, number: 0, status: "verified" },
      embed: { kind: "static", versionId: built.versionId },
    });
  });

  it("offers no static version while the Vite head did not build", async () => {
    const session = await visitor();
    const failed = await codeProject(session, "vite-react", "failed");
    const page = await findCodeProjectPage(app, session, failed.projectId, STUDIO_ON);
    expect(page?.embed).toEqual({ kind: "static", versionId: null });
  });

  it("frames a server build from a deployment whatever its head", async () => {
    const session = await visitor();
    const server = await codeProject(session, "next-app", "failed");
    const page = await findCodeProjectPage(app, session, server.projectId, STUDIO_ON);
    expect(page?.embed).toEqual({ kind: "deployment", versionId: server.versionId });
  });

  it("finds nothing for a kit project, another workspace, a bad id or while the code tier is off", async () => {
    const session = await visitor();
    const built = await codeProject(session, "vite-react", "verified");
    const kitId = randomUUID();
    await withTenant(app.db, session.userId, (tx) =>
      tx.insert(studioProjects).values({
        id: kitId,
        workspaceId: session.workspaceId,
        name: "Paws",
        archetype: "landing",
      }),
    );
    expect(await findCodeProjectPage(app, session, kitId, STUDIO_ON)).toBeNull();
    expect(await findCodeProjectPage(app, await visitor(), built.projectId, STUDIO_ON)).toBeNull();
    expect(await findCodeProjectPage(app, session, "not-a-uuid", STUDIO_ON)).toBeNull();
    expect(await findCodeProjectPage(app, session, built.projectId, OFF)).toBeNull();
  });
});
