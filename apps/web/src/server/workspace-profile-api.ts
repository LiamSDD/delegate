import {
  createSkill,
  deleteSkill,
  exportWorkspaceStudio,
  getWorkspaceProfile,
  listSkills,
  saveWorkspaceProfile,
  SettingsForbiddenError,
  SkillConflictError,
  SkillLimitError,
  updateSkill,
  type SkillRow,
} from "@delegate/db/studio-settings";
import { detectInjection } from "@delegate/runtime/security";
import {
  GUIDANCE_LIMITS,
  SkillImportRequestSchema,
  SkillInputSchema,
  SkillNameSchema,
  SkillSchema,
  WorkspaceProfileSchema,
  WorkspaceProfileUpdateSchema,
  type Skill,
} from "@delegate/studio";
import { z } from "zod";

import { type ApiDeps, apiError, isSameOrigin, mintableGuest, readCookie } from "./api";
import type { AppDatabase } from "./db";
import { type GuestSession, readGuest, SESSION_COOKIE, unsavedGuest } from "./session";
import { tenantOf } from "./studio/guidance";

const NO_STORE = { "Cache-Control": "no-store", "X-Robots-Tag": "noindex, nofollow" };
const BODY_BYTES = 24 * 1024;

export const WORKSPACE_COPY = {
  forbidden: "Only the workspace's owner or an admin can change these settings.",
  notJson: "Send the settings as JSON.",
  invalid: "These settings are not valid.",
  conflict: "A skill with this name already exists. Pick another name.",
  limit: `This workspace already has ${String(GUIDANCE_LIMITS.skillsPerWorkspace)} skills. Delete one to add another.`,
  notFound: "No such skill in this workspace.",
  noWorkspace: "This browser has no workspace to export yet.",
  importFailed: "That page could not be read. Check the address and that it is public.",
  importType: "That address is not a text, Markdown or HTML page.",
  importEmpty: "That page has no text to turn into a skill.",
  importInjection:
    "That page contains text addressed to an AI system, so it was not imported. Copy the parts you trust into a new skill instead.",
} as const;

export type SkillFetch = (
  url: string,
  signal: AbortSignal,
) => Promise<{ contentType: string; text: string; finalUrl: string }>;

export interface WorkspaceProfileDeps {
  api: Pick<ApiDeps, "app" | "secret" | "production">;
  fetchSkill: SkillFetch;
}

interface Opened {
  app: AppDatabase;
  session: GuestSession;
  saved: boolean;
  headers: Record<string, string>;
}

async function open(
  request: Request,
  deps: WorkspaceProfileDeps,
  write: boolean,
): Promise<Opened | Response> {
  if (write && !isSameOrigin(request))
    return apiError(403, "forbidden_origin", "Cross-origin requests cannot change settings.");
  const app = await deps.api.app();
  if (!write) {
    const existing = await readGuest(app, readCookie(request, SESSION_COOKIE), deps.api.secret());
    return { app, session: existing ?? unsavedGuest(), saved: existing !== null, headers: {} };
  }
  const guest = await mintableGuest(request, app, deps.api);
  return guest instanceof Response ? guest : { app, ...guest, saved: true };
}

function json(status: number, body: unknown, headers: Record<string, string>): Response {
  return Response.json(body, { status, headers: { ...NO_STORE, ...headers } });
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

function invalid(error: z.ZodError | null, headers: Record<string, string>): Response {
  return apiError(
    400,
    error === null ? "invalid_json" : "invalid_request",
    error === null ? WORKSPACE_COPY.notJson : WORKSPACE_COPY.invalid,
    {
      headers,
      ...(error === null
        ? {}
        : {
            issues: error.issues
              .slice(0, 6)
              .map((issue) => `${issue.path.join(".")}: ${issue.message}`),
          }),
    },
  );
}

function refused(error: unknown, headers: Record<string, string>): Response {
  if (error instanceof SettingsForbiddenError)
    return apiError(403, "forbidden", WORKSPACE_COPY.forbidden, { headers });
  if (error instanceof SkillConflictError)
    return apiError(409, "invalid_request", WORKSPACE_COPY.conflict, { headers });
  if (error instanceof SkillLimitError)
    return apiError(409, "invalid_request", WORKSPACE_COPY.limit, { headers });
  throw error;
}

export function skillView(row: SkillRow): Skill {
  return SkillSchema.parse({
    id: row.id,
    name: row.name,
    description: row.description,
    triggers: row.triggers,
    body: row.body,
    source: row.source,
    sourceUrl: row.sourceUrl,
    updatedAt: row.updatedAt.toISOString(),
  });
}

export const WorkspaceSettingsViewSchema = z.strictObject({
  profile: WorkspaceProfileSchema,
  skills: z.array(SkillSchema),
});
export type WorkspaceSettingsView = z.infer<typeof WorkspaceSettingsViewSchema>;

export async function workspaceSettingsView(
  app: AppDatabase,
  session: GuestSession,
): Promise<WorkspaceSettingsView> {
  const tenant = tenantOf(session);
  const [profile, skills] = await Promise.all([
    getWorkspaceProfile(app.db, tenant),
    listSkills(app.db, tenant),
  ]);
  return WorkspaceSettingsViewSchema.parse({
    profile: {
      workspaceId: session.workspaceId,
      name: profile?.name ?? "Workspace",
      instructions: profile?.instructions ?? "",
    },
    skills: skills.map(skillView),
  });
}

export async function handleGetWorkspace(
  request: Request,
  deps: WorkspaceProfileDeps,
): Promise<Response> {
  const opened = await open(request, deps, false);
  if (opened instanceof Response) return opened;
  return json(200, await workspaceSettingsView(opened.app, opened.session), opened.headers);
}

export async function handleSaveWorkspace(
  request: Request,
  deps: WorkspaceProfileDeps,
): Promise<Response> {
  const opened = await open(request, deps, true);
  if (opened instanceof Response) return opened;
  const body = await readBody(request);
  if (body === undefined) return invalid(null, opened.headers);
  const parsed = WorkspaceProfileUpdateSchema.safeParse(body);
  if (!parsed.success) return invalid(parsed.error, opened.headers);
  try {
    await saveWorkspaceProfile(opened.app.db, tenantOf(opened.session), {
      ...(parsed.data.name === undefined ? {} : { name: parsed.data.name }),
      ...(parsed.data.instructions === undefined ? {} : { instructions: parsed.data.instructions }),
    });
  } catch (error) {
    return refused(error, opened.headers);
  }
  return json(200, await workspaceSettingsView(opened.app, opened.session), opened.headers);
}

const SkillCreateSchema = SkillInputSchema.extend({
  sourceUrl: z
    .url({ protocol: /^https$/ })
    .max(2048)
    .optional(),
});

export async function handleCreateSkill(
  request: Request,
  deps: WorkspaceProfileDeps,
): Promise<Response> {
  const opened = await open(request, deps, true);
  if (opened instanceof Response) return opened;
  const body = await readBody(request);
  if (body === undefined) return invalid(null, opened.headers);
  const parsed = SkillCreateSchema.safeParse(body);
  if (!parsed.success) return invalid(parsed.error, opened.headers);
  try {
    const row = await createSkill(opened.app.db, tenantOf(opened.session), {
      name: parsed.data.name,
      description: parsed.data.description,
      triggers: [...new Set(parsed.data.triggers)],
      body: parsed.data.body,
      source: parsed.data.sourceUrl === undefined ? "manual" : "url",
      sourceUrl: parsed.data.sourceUrl ?? null,
    });
    return json(201, skillView(row), opened.headers);
  } catch (error) {
    return refused(error, opened.headers);
  }
}

export async function handleUpdateSkill(
  request: Request,
  skillId: string,
  deps: WorkspaceProfileDeps,
): Promise<Response> {
  const opened = await open(request, deps, true);
  if (opened instanceof Response) return opened;
  if (!z.uuid().safeParse(skillId).success)
    return apiError(404, "not_found", WORKSPACE_COPY.notFound, { headers: opened.headers });
  const body = await readBody(request);
  if (body === undefined) return invalid(null, opened.headers);
  const parsed = SkillInputSchema.safeParse(body);
  if (!parsed.success) return invalid(parsed.error, opened.headers);
  try {
    const row = await updateSkill(opened.app.db, tenantOf(opened.session), skillId, {
      name: parsed.data.name,
      description: parsed.data.description,
      triggers: [...new Set(parsed.data.triggers)],
      body: parsed.data.body,
    });
    if (row === null)
      return apiError(404, "not_found", WORKSPACE_COPY.notFound, { headers: opened.headers });
    return json(200, skillView(row), opened.headers);
  } catch (error) {
    return refused(error, opened.headers);
  }
}

export async function handleDeleteSkill(
  request: Request,
  skillId: string,
  deps: WorkspaceProfileDeps,
): Promise<Response> {
  const opened = await open(request, deps, true);
  if (opened instanceof Response) return opened;
  if (!z.uuid().safeParse(skillId).success)
    return apiError(404, "not_found", WORKSPACE_COPY.notFound, { headers: opened.headers });
  try {
    const removed = await deleteSkill(opened.app.db, tenantOf(opened.session), skillId);
    if (!removed)
      return apiError(404, "not_found", WORKSPACE_COPY.notFound, { headers: opened.headers });
  } catch (error) {
    return refused(error, opened.headers);
  }
  return new Response(null, { status: 204, headers: { ...NO_STORE, ...opened.headers } });
}

export const SkillDraftSchema = z.strictObject({
  name: SkillNameSchema,
  description: z.string().max(GUIDANCE_LIMITS.skillDescriptionChars),
  body: z.string().min(1).max(GUIDANCE_LIMITS.skillBodyChars),
  sourceUrl: z.url(),
  truncated: z.boolean(),
  trust: z.literal("untrusted"),
});
export type SkillDraft = z.infer<typeof SkillDraftSchema>;

export function pageText(contentType: string, raw: string): string | null {
  const type = contentType.toLowerCase();
  const html = type.includes("text/html");
  if (!html && !type.startsWith("text/") && !type.includes("markdown")) return null;
  const text = html
    ? raw
        .replace(/<(script|style|noscript|template)[\s\S]*?<\/\1>/gi, " ")
        .replace(/<!--[\s\S]*?-->/g, " ")
        .replace(/<(br|\/p|\/li|\/h[1-6]|\/div)>/gi, "\n")
        .replace(/<[^>]+>/g, " ")
        .replace(/&nbsp;/g, " ")
        .replace(/&amp;/g, "&")
        .replace(/&lt;/g, "<")
        .replace(/&gt;/g, ">")
    : raw;
  return text
    .normalize("NFKC")
    .replace(/\p{Cf}/gu, "")
    .replace(/[ \t]+/g, " ")
    .replace(/\n\s*\n\s*\n+/g, "\n\n")
    .trim();
}

function nameFrom(url: URL, wanted: string | undefined): string {
  if (wanted !== undefined) return wanted;
  const last =
    url.pathname
      .split("/")
      .filter((part) => part !== "")
      .at(-1) ?? url.hostname;
  const slug = last
    .replace(/\.(md|markdown|txt|html?)$/i, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
  return SkillNameSchema.safeParse(slug).success ? slug : "imported-skill";
}

export async function handleImportSkill(
  request: Request,
  deps: WorkspaceProfileDeps,
): Promise<Response> {
  const opened = await open(request, deps, true);
  if (opened instanceof Response) return opened;
  const body = await readBody(request);
  if (body === undefined) return invalid(null, opened.headers);
  const parsed = SkillImportRequestSchema.safeParse(body);
  if (!parsed.success) return invalid(parsed.error, opened.headers);
  let page: Awaited<ReturnType<SkillFetch>>;
  try {
    page = await deps.fetchSkill(
      parsed.data.url,
      AbortSignal.any([request.signal, AbortSignal.timeout(15_000)]),
    );
  } catch {
    return apiError(422, "invalid_url", WORKSPACE_COPY.importFailed, { headers: opened.headers });
  }
  const text = pageText(page.contentType, page.text);
  if (text === null)
    return apiError(422, "invalid_request", WORKSPACE_COPY.importType, { headers: opened.headers });
  if (text === "")
    return apiError(422, "invalid_request", WORKSPACE_COPY.importEmpty, {
      headers: opened.headers,
    });
  if (detectInjection(text) !== undefined)
    return apiError(422, "invalid_request", WORKSPACE_COPY.importInjection, {
      headers: opened.headers,
    });
  const truncated = text.length > GUIDANCE_LIMITS.skillBodyChars;
  const url = new URL(page.finalUrl);
  const firstLine = text.split("\n").find((line) => line.trim() !== "") ?? "";
  return json(
    200,
    SkillDraftSchema.parse({
      name: nameFrom(url, parsed.data.name),
      description: firstLine.replace(/^#+\s*/, "").slice(0, GUIDANCE_LIMITS.skillDescriptionChars),
      body: text.slice(0, GUIDANCE_LIMITS.skillBodyChars),
      sourceUrl: url.href,
      truncated,
      trust: "untrusted",
    }),
    opened.headers,
  );
}

export async function handleExportWorkspace(
  request: Request,
  deps: WorkspaceProfileDeps,
): Promise<Response> {
  const opened = await open(request, deps, false);
  if (opened instanceof Response) return opened;
  if (!opened.saved) return apiError(404, "not_found", WORKSPACE_COPY.noWorkspace);
  const tenant = tenantOf(opened.session);
  const [profile, studio] = await Promise.all([
    getWorkspaceProfile(opened.app.db, tenant),
    exportWorkspaceStudio(opened.app.db, tenant),
  ]);
  const at = new Date();
  const body = JSON.stringify(
    {
      format: "delegate.workspace-studio-export",
      version: 1,
      exportedAt: at.toISOString(),
      workspace: {
        id: opened.session.workspaceId,
        name: profile?.name ?? null,
        instructions: profile?.instructions ?? "",
      },
      ...studio,
    },
    null,
    2,
  );
  return new Response(body, {
    status: 200,
    headers: {
      ...NO_STORE,
      ...opened.headers,
      "Content-Type": "application/json; charset=utf-8",
      "Content-Disposition": `attachment; filename="delegate-workspace-${opened.session.workspaceId.slice(0, 8)}-${at.toISOString().slice(0, 10)}.json"`,
    },
  });
}
