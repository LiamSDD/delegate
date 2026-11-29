import {
  githubInstallations,
  runs,
  studioProjects,
  studioPublications,
  studioVersions,
  type TenantTx,
  withTenant,
} from "@delegate/db";
import {
  fillCounts,
  ProjectSchema,
  PublicationSchema,
  VersionWithSpecSchema,
  type Project,
  type ProjectSpec,
  type Publication,
  type StoreRefusal,
  type StudioStore,
  type VersionWithSpec,
} from "@delegate/studio";
import { specHash } from "@delegate/studio/node";
import { createFakeCompiler } from "@delegate/studio/testing";
import { and, desc, eq, sql } from "drizzle-orm";
import { z } from "zod";

import type { AppDatabase } from "@/server/db";
import type { GuestSession } from "@/server/session";

const iso = (value: Date | null) => (value === null ? null : value.toISOString());

function project(row: typeof studioProjects.$inferSelect, versions: number): Project {
  return ProjectSchema.parse({
    id: row.id,
    workspaceId: row.workspaceId,
    name: row.name,
    archetype: row.archetype,
    status: row.status,
    headVersionId: row.headVersionId,
    activeRunId: row.activeRunId,
    versions,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    expiresAt: iso(row.expiresAt),
  });
}

function version(row: typeof studioVersions.$inferSelect): VersionWithSpec {
  return VersionWithSpecSchema.parse({
    id: row.id,
    projectId: row.projectId,
    number: row.number,
    parentVersionId: row.parentVersionId,
    runId: row.runId,
    label: row.label,
    specHash: row.specHash,
    outputHash: row.outputHash,
    kitVersion: row.kitVersion,
    mode: row.mode,
    status: row.status,
    blocks: row.blocks,
    checks: row.checks ?? null,
    createdAt: row.createdAt.toISOString(),
    spec: row.spec,
  });
}

function publication(row: typeof studioPublications.$inferSelect): Publication {
  return PublicationSchema.parse({
    id: row.id,
    projectId: row.projectId,
    versionId: row.versionId,
    slug: row.slug,
    status: row.status,
    specHash: row.specHash,
    outputHash: row.outputHash,
    kitVersion: row.kitVersion,
    runId: row.runId,
    publishedByGithubLogin: row.githubLogin,
    reports: row.reports,
    createdAt: row.createdAt.toISOString(),
    expiresAt: row.expiresAt.toISOString(),
    suspendedReason: row.suspendedReason,
  });
}

function refusalOf(error: unknown): StoreRefusal {
  const cause = error instanceof Error && error.cause instanceof Error ? error.cause.message : "";
  const text = error instanceof Error ? `${error.message} ${cause}` : "";
  if (text.includes("may not publish")) return "identity_denied";
  if (text.includes("taken down")) return "not_authorised";
  if (text.includes("publication limit")) return "publication_limit";
  if (text.includes("connected GitHub account")) return "not_authorised";
  return "run_unknown";
}

const unused = (name: string) => () =>
  Promise.reject(new Error(`${name} is not part of this test store`));

export function pgShipStore(app: AppDatabase, session: GuestSession): StudioStore {
  const tx = <T>(work: (t: TenantTx) => Promise<T>) => withTenant(app.db, session.userId, work);
  return {
    createProject: unused("createProject"),
    listProjects: unused("listProjects"),
    listProjectCards: unused("listProjectCards"),
    archiveProject: unused("archiveProject"),
    claimRun: unused("claimRun"),
    releaseRun: unused("releaseRun"),
    commitVersion: unused("commitVersion"),
    listVersions: unused("listVersions"),
    moveHead: unused("moveHead"),
    putBlob: unused("putBlob"),
    createAiKey: unused("createAiKey"),
    listAiKeys: unused("listAiKeys"),
    revokeAiKey: unused("revokeAiKey"),
    getBlob: () => Promise.resolve(null),
    getProject: (projectId) =>
      tx(async (t) => {
        const [row] = await t.select().from(studioProjects).where(eq(studioProjects.id, projectId));
        return row === undefined ? null : project(row, 1);
      }),
    getVersion: (projectId, versionId) =>
      tx(async (t) => {
        const [row] = await t
          .select()
          .from(studioVersions)
          .where(and(eq(studioVersions.projectId, projectId), eq(studioVersions.id, versionId)));
        return row === undefined ? null : version(row);
      }),
    headVersion: (projectId) =>
      tx(async (t) => {
        const [row] = await t
          .select()
          .from(studioVersions)
          .where(eq(studioVersions.projectId, projectId))
          .orderBy(desc(studioVersions.number))
          .limit(1);
        return row === undefined ? null : version(row);
      }),
    listPublications: (projectId) =>
      tx(async (t) =>
        (
          await t
            .select()
            .from(studioPublications)
            .where(eq(studioPublications.projectId, projectId))
        ).map(publication),
      ),
    async publish(input) {
      try {
        const rows = await tx((t) =>
          t.execute(
            sql`select id from publish_studio_version(${input.projectId}::uuid, ${input.versionId}::uuid, ${input.runId}::uuid, ${input.specHash}, ${input.outputHash}, ${input.kitVersion}, ${input.slug}, ${input.expiresAt.toISOString()}::timestamptz)`,
          ),
        );
        const id = z.object({ rows: z.array(z.object({ id: z.uuid() })) }).parse(rows).rows[0]?.id;
        const [row] =
          id === undefined
            ? []
            : await tx((t) =>
                t.select().from(studioPublications).where(eq(studioPublications.id, id)),
              );
        return row === undefined
          ? { ok: false, refusal: "run_unknown" }
          : { ok: true, value: publication(row) };
      } catch (error: unknown) {
        return { ok: false, refusal: refusalOf(error) };
      }
    },
    revokePublication: (publicationId) =>
      tx(async (t) => {
        const result = await t.execute(
          sql`select revoke_studio_publication(${publicationId}::uuid) as revoked`,
        );
        return (
          z.object({ rows: z.array(z.object({ revoked: z.boolean() })) }).parse(result).rows[0]
            ?.revoked === true
        );
      }),
  };
}

export interface SeededShipProject {
  projectId: string;
  versionId: string;
  buildRunId: string;
  spec: ProjectSpec;
}

let installations = 9_000;

export function inJsonbKeyOrder<T>(value: T): T {
  if (Array.isArray(value)) return value.map(inJsonbKeyOrder) as T;
  if (value === null || typeof value !== "object") return value;
  const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) => {
    const left = Buffer.byteLength(a);
    const right = Buffer.byteLength(b);
    return left !== right ? left - right : a < b ? -1 : a > b ? 1 : 0;
  });
  return Object.fromEntries(entries.map(([key, entry]) => [key, inJsonbKeyOrder(entry)])) as T;
}

export async function connectGithub(
  app: AppDatabase,
  session: GuestSession,
  login = "octocat",
  githubUserId?: number,
): Promise<void> {
  installations += 1;
  await withTenant(app.db, session.userId, (t) =>
    t.insert(githubInstallations).values({
      workspaceId: session.workspaceId,
      installationId: installations,
      accountLogin: login,
      accountType: "User",
      repositorySelection: "selected",
      githubUserId: githubUserId ?? 700_000 + installations,
      githubLogin: login,
    }),
  );
}

export async function seedShipProject(
  app: AppDatabase,
  session: GuestSession,
  spec: (projectId: string) => ProjectSpec,
): Promise<SeededShipProject> {
  return withTenant(app.db, session.userId, async (t) => {
    const [created] = await t
      .insert(studioProjects)
      .values({ workspaceId: session.workspaceId, name: "Paws of Leeds", archetype: "landing" })
      .returning();
    if (created === undefined) throw new Error("project not created");
    const [run] = await t
      .insert(runs)
      .values({ workspaceId: session.workspaceId, mission: "studio", input: {} })
      .returning({ id: runs.id });
    if (run === undefined) throw new Error("run not created");
    const value = inJsonbKeyOrder(spec(created.id));
    const compiled = createFakeCompiler().compile(value, "preview");
    if (!compiled.ok) throw new Error("the seed spec does not compile");
    const [row] = await t
      .insert(studioVersions)
      .values({
        projectId: created.id,
        workspaceId: session.workspaceId,
        number: 0,
        runId: run.id,
        label: "First version",
        spec: value,
        specHash: specHash(value),
        outputHash: compiled.manifest.outputHash,
        kitVersion: value.kitVersion,
        mode: "fallback",
        status: "checked",
        blocks: fillCounts(value),
      })
      .returning({ id: studioVersions.id });
    if (row === undefined) throw new Error("version not created");
    return { projectId: created.id, versionId: row.id, buildRunId: run.id, spec: value };
  });
}
