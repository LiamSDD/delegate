import {
  deleteStudioProject,
  getProjectSettings,
  listBookmarks,
  pageViews,
  removeBookmark,
  saveProjectSettings,
  setBookmark,
  SettingsForbiddenError,
  type BookmarkRow,
  type ProjectSettingsPatch,
  type ProjectSettingsRow,
} from "@delegate/db/studio-settings";
import { readAppAnalytics } from "@delegate/db/studio-data";
import {
  AppAnalyticsSchema,
  PageViewsSchema,
  ProjectSettingsSchema,
  ProjectSettingsUpdateSchema,
  VersionBookmarkRequestSchema,
  VersionBookmarkSchema,
  type ProjectSettings,
  type ProjectSettingsUpdate,
} from "@delegate/studio";
import { z } from "zod";

import type { ApiDeps } from "../api";
import type { AppDatabase } from "../db";
import type { GuestSession } from "../session";
import { tenantOf } from "./guidance";
import { isStudioSettingsEnabled, type StudioSettingsFeature } from "@/flags";

import { guardStudio, studioError, studioSession, studioUnavailable } from "./http";
import { studioParts } from "./projects-api";
import { embedStore } from "./embed-store";
import { removeHostedAppForProject } from "./hosted-apps";
import { listProjectPublicLinks, publicLinkStore } from "./public-store";

type Env = Record<string, string | undefined>;

const BODY_BYTES = 16 * 1024;
export const VIEW_DAYS = 30;

export const SETTINGS_COPY = {
  notFound: "No such project in this workspace.",
  versionNotFound: "No such version in this project.",
  notJson: "Send the settings as JSON.",
  invalid: "These settings are not valid.",
  forbidden: "Your role in this workspace cannot change this project's settings.",
  runActive: "A build is running on this project. Wait for it to finish, then delete it.",
  kitRename:
    "A site's name is part of its versions: rename it with a direct edit so the new name is checked and saved as a version.",
  notReady: "Studio is switched on here, but its store is not ready.",
} as const;

const NO_STORE = { "Cache-Control": "no-store", "X-Robots-Tag": "noindex, nofollow" };

function json(status: number, body: unknown, headers: Record<string, string>): Response {
  return Response.json(body, { status, headers: { ...NO_STORE, ...headers } });
}

export function settingsView(row: ProjectSettingsRow): ProjectSettings {
  return ProjectSettingsSchema.parse({
    projectId: row.projectId,
    tier: row.tier,
    name: row.name,
    description: row.description,
    category: row.category,
    instructions: row.instructions,
    linkVisibility: row.linkVisibility,
    analytics: row.analytics,
    updatedAt: row.updatedAt === null ? null : row.updatedAt.toISOString(),
  });
}

function bookmarkView(row: BookmarkRow) {
  return VersionBookmarkSchema.parse({
    versionId: row.versionId,
    name: row.name,
    createdAt: row.createdAt.toISOString(),
  });
}

interface Opened {
  app: AppDatabase;
  session: GuestSession;
  headers: Record<string, string>;
}

async function open(
  request: Request,
  deps: ApiDeps,
  env: Env,
  write: boolean,
  feature: StudioSettingsFeature = "projectSettings",
): Promise<Opened | Response> {
  const guarded = guardStudio(env);
  if (guarded !== null) return guarded;
  if (!isStudioSettingsEnabled(env, feature)) return studioUnavailable();
  const studio = await studioSession(request, deps, { write, tokens: !write });
  if (studio instanceof Response) return studio;
  return { app: studio.app, session: studio.session, headers: studio.headers };
}

async function readBody(request: Request): Promise<unknown> {
  if (!(request.headers.get("content-type") ?? "").toLowerCase().startsWith("application/json"))
    return undefined;
  const text = await request.text();
  if (new TextEncoder().encode(text).byteLength > BODY_BYTES) return undefined;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

function definedPatch(update: ProjectSettingsUpdate): ProjectSettingsPatch {
  const patch: ProjectSettingsPatch = {};
  if (update.name !== undefined) patch.name = update.name;
  if (update.description !== undefined) patch.description = update.description;
  if (update.category !== undefined) patch.category = update.category;
  if (update.instructions !== undefined) patch.instructions = update.instructions;
  if (update.linkVisibility !== undefined) patch.linkVisibility = update.linkVisibility;
  if (update.analytics !== undefined) patch.analytics = update.analytics;
  return patch;
}

const isUuid = (value: string) => z.uuid().safeParse(value).success;

function notFound(headers: Record<string, string>): Response {
  return studioError(404, "not_found", SETTINGS_COPY.notFound, { headers });
}

function forbidden(headers: Record<string, string>): Response {
  return studioError(403, "not_authorised", SETTINGS_COPY.forbidden, { headers });
}

export async function handleGetProjectSettings(
  request: Request,
  projectId: string,
  deps: ApiDeps,
  env: Env = process.env,
): Promise<Response> {
  const opened = await open(request, deps, env, false);
  if (opened instanceof Response) return opened;
  if (!isUuid(projectId)) return notFound(opened.headers);
  const row = await getProjectSettings(opened.app.db, tenantOf(opened.session), projectId);
  if (row === null) return notFound(opened.headers);
  return json(200, settingsView(row), opened.headers);
}

export async function handleSaveProjectSettings(
  request: Request,
  projectId: string,
  deps: ApiDeps,
  env: Env = process.env,
): Promise<Response> {
  const opened = await open(request, deps, env, true);
  if (opened instanceof Response) return opened;
  if (!isUuid(projectId)) return notFound(opened.headers);
  const body = await readBody(request);
  if (body === undefined)
    return studioError(400, "invalid_request", SETTINGS_COPY.notJson, { headers: opened.headers });
  const parsed = ProjectSettingsUpdateSchema.safeParse(body);
  if (!parsed.success)
    return studioError(400, "invalid_request", SETTINGS_COPY.invalid, {
      issues: parsed.error.issues
        .slice(0, 6)
        .map((issue) => `${issue.path.join(".")}: ${issue.message}`),
      headers: opened.headers,
    });
  const tenant = tenantOf(opened.session);
  if (parsed.data.name !== undefined) {
    const current = await getProjectSettings(opened.app.db, tenant, projectId);
    if (current === null) return notFound(opened.headers);
    if (current.tier === "kit" && current.name !== parsed.data.name)
      return studioError(400, "invalid_request", SETTINGS_COPY.kitRename, {
        headers: opened.headers,
      });
  }
  try {
    const row = await saveProjectSettings(
      opened.app.db,
      tenant,
      projectId,
      definedPatch(parsed.data),
    );
    if (row === null) return notFound(opened.headers);
    return json(200, settingsView(row), opened.headers);
  } catch (error) {
    if (error instanceof SettingsForbiddenError) return forbidden(opened.headers);
    throw error;
  }
}

export async function handleDeleteProject(
  request: Request,
  projectId: string,
  deps: ApiDeps,
  env: Env = process.env,
): Promise<Response> {
  const opened = await open(request, deps, env, true);
  if (opened instanceof Response) return opened;
  if (!isUuid(projectId)) return notFound(opened.headers);
  try {
    await removeHostedAppForProject({ env }, opened.app, opened.session, projectId);
  } catch {
    return studioError(
      502,
      "hosting_refused",
      "The hosted app of this project could not be removed from Vercel, so the project was kept. Try again in a minute.",
      { headers: opened.headers },
    );
  }
  const outcome = await deleteStudioProject(opened.app.db, tenantOf(opened.session), projectId);
  if (outcome === "not_found") return notFound(opened.headers);
  if (outcome === "run_active")
    return studioError(409, "run_active", SETTINGS_COPY.runActive, { headers: opened.headers });
  return new Response(null, { status: 204, headers: { ...NO_STORE, ...opened.headers } });
}

export const UnpublishedSchema = z.strictObject({
  shareLinks: z.number().int().nonnegative(),
  publicLinks: z.number().int().nonnegative(),
  embeds: z.number().int().nonnegative(),
});

export async function handleUnpublishAll(
  request: Request,
  projectId: string,
  deps: ApiDeps,
  env: Env = process.env,
): Promise<Response> {
  const opened = await open(request, deps, env, true);
  if (opened instanceof Response) return opened;
  if (!isUuid(projectId)) return notFound(opened.headers);
  const row = await getProjectSettings(opened.app.db, tenantOf(opened.session), projectId);
  if (row === null) return notFound(opened.headers);
  let shareLinks = 0;
  let publicLinks = 0;
  if (row.tier === "kit") {
    const parts = await studioParts(opened.app, opened.session, deps);
    if (parts === undefined)
      return studioError(503, "not_available", SETTINGS_COPY.notReady, { headers: opened.headers });
    for (const publication of await parts.store.listPublications(projectId))
      if (publication.status === "live" && (await parts.store.revokePublication(publication.id)))
        shareLinks += 1;
    const links = publicLinkStore(opened.app, opened.session);
    for (const link of await listProjectPublicLinks(opened.app, opened.session, projectId))
      if (link.status === "live" && (await links.remove(link.id))) publicLinks += 1;
  }
  const embeds = embedStore(opened.app, opened.session);
  let revoked = 0;
  for (const embed of await embeds.listForProject(projectId)) {
    if (embed.status === "revoked") continue;
    const result = await embeds.setStatus(embed.id, "revoked");
    if (result.ok) revoked += 1;
  }
  return json(
    200,
    UnpublishedSchema.parse({ shareLinks, publicLinks, embeds: revoked }),
    opened.headers,
  );
}

export async function handlePageViews(
  request: Request,
  projectId: string,
  deps: ApiDeps,
  env: Env = process.env,
): Promise<Response> {
  const opened = await open(request, deps, env, false);
  if (opened instanceof Response) return opened;
  if (!isUuid(projectId)) return notFound(opened.headers);
  const tenant = tenantOf(opened.session);
  const row = await getProjectSettings(opened.app.db, tenant, projectId);
  if (row === null) return notFound(opened.headers);
  const days =
    row.tier === "kit" ? await pageViews(opened.app.db, tenant, projectId, VIEW_DAYS) : [];
  return json(
    200,
    PageViewsSchema.parse({ days, total: days.reduce((sum, day) => sum + day.views, 0) }),
    opened.headers,
  );
}

export async function handleAppAnalytics(
  request: Request,
  projectId: string,
  deps: ApiDeps,
  env: Env = process.env,
): Promise<Response> {
  const opened = await open(request, deps, env, false);
  if (opened instanceof Response) return opened;
  if (!isUuid(projectId)) return notFound(opened.headers);
  const report = await readAppAnalytics(opened.app.db, tenantOf(opened.session), projectId);
  if (report === null) return notFound(opened.headers);
  return json(200, AppAnalyticsSchema.parse(report), opened.headers);
}

export const BookmarksSchema = z.strictObject({ bookmarks: z.array(VersionBookmarkSchema) });

export async function handleListBookmarks(
  request: Request,
  projectId: string,
  deps: ApiDeps,
  env: Env = process.env,
): Promise<Response> {
  const opened = await open(request, deps, env, false, "bookmarks");
  if (opened instanceof Response) return opened;
  if (!isUuid(projectId)) return notFound(opened.headers);
  const rows = await listBookmarks(opened.app.db, tenantOf(opened.session), projectId);
  return json(200, BookmarksSchema.parse({ bookmarks: rows.map(bookmarkView) }), opened.headers);
}

export async function handleSetBookmark(
  request: Request,
  projectId: string,
  versionId: string,
  deps: ApiDeps,
  env: Env = process.env,
): Promise<Response> {
  const opened = await open(request, deps, env, true, "bookmarks");
  if (opened instanceof Response) return opened;
  if (!isUuid(projectId) || !isUuid(versionId)) return notFound(opened.headers);
  const parsed = VersionBookmarkRequestSchema.safeParse(await readBody(request));
  if (!parsed.success)
    return studioError(400, "invalid_request", "Name the bookmark in 1 to 60 characters.", {
      headers: opened.headers,
    });
  const row = await setBookmark(
    opened.app.db,
    tenantOf(opened.session),
    projectId,
    versionId,
    parsed.data.name,
  );
  if (row === null)
    return studioError(404, "not_found", SETTINGS_COPY.versionNotFound, {
      headers: opened.headers,
    });
  return json(200, bookmarkView(row), opened.headers);
}

export async function handleRemoveBookmark(
  request: Request,
  projectId: string,
  versionId: string,
  deps: ApiDeps,
  env: Env = process.env,
): Promise<Response> {
  const opened = await open(request, deps, env, true, "bookmarks");
  if (opened instanceof Response) return opened;
  if (!isUuid(projectId) || !isUuid(versionId)) return notFound(opened.headers);
  await removeBookmark(opened.app.db, tenantOf(opened.session), projectId, versionId);
  return new Response(null, { status: 204, headers: { ...NO_STORE, ...opened.headers } });
}
