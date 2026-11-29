import {
  AppAnalyticsSchema,
  PageViewsSchema,
  ProjectSettingsSchema,
  SkillSchema,
  STUDIO_SETTINGS_API,
  StudioChatEventSchema,
  StudioPlanDraftSchema,
  VersionBookmarkSchema,
  WorkspaceProfileSchema,
  type PageViews,
  type ProjectSettings,
  type ProjectSettingsUpdate,
  type Skill,
  type SkillInput,
  type StudioChatEvent,
  type StudioChatTurn,
  type StudioPlanDraft,
  type VersionBookmark,
  type WorkspaceProfile,
  type WorkspaceProfileUpdate,
} from "@delegate/studio";
import { z } from "zod";

export type SettingsResult<T> = { ok: true; data: T } | { ok: false; message: string };

const ErrorSchema = z.object({
  error: z.object({ message: z.string().min(1), issues: z.array(z.string()).optional() }),
});

const NETWORK = "Could not reach Delegate. Check your connection and try again.";

async function request<T>(
  path: string,
  schema: z.ZodType<T>,
  init: RequestInit = {},
): Promise<SettingsResult<T>> {
  let response: Response;
  try {
    response = await fetch(path, { cache: "no-store", ...init });
  } catch {
    return { ok: false, message: NETWORK };
  }
  if (response.status === 204) {
    const empty = schema.safeParse(null);
    return empty.success
      ? { ok: true, data: empty.data }
      : { ok: false, message: "Unexpected reply." };
  }
  const body: unknown = await response.json().catch(() => null);
  if (response.ok) {
    const parsed = schema.safeParse(body);
    return parsed.success
      ? { ok: true, data: parsed.data }
      : { ok: false, message: "The server sent a reply this page does not understand." };
  }
  const failure = ErrorSchema.safeParse(body);
  return {
    ok: false,
    message: failure.success
      ? failure.data.error.message
      : `The server answered HTTP ${String(response.status)}.`,
  };
}

function send(method: string, body: unknown): RequestInit {
  return {
    method,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  };
}

const Nothing = z.null();

export const WorkspaceViewSchema = z.object({
  profile: WorkspaceProfileSchema,
  skills: z.array(SkillSchema),
});
export type WorkspaceView = z.infer<typeof WorkspaceViewSchema>;

export const SkillDraftSchema = z.object({
  name: z.string(),
  description: z.string(),
  body: z.string(),
  sourceUrl: z.string(),
  truncated: z.boolean(),
  trust: z.literal("untrusted"),
});
export type SkillDraft = z.infer<typeof SkillDraftSchema>;

export const UnpublishedSchema = z.object({
  shareLinks: z.number(),
  publicLinks: z.number(),
  embeds: z.number(),
});
export type Unpublished = z.infer<typeof UnpublishedSchema>;

export const settingsClient = {
  workspace: () => request(STUDIO_SETTINGS_API.workspace, WorkspaceViewSchema),
  saveWorkspace: (update: WorkspaceProfileUpdate) =>
    request(STUDIO_SETTINGS_API.workspace, WorkspaceViewSchema, send("PATCH", update)),
  createSkill: (input: SkillInput & { sourceUrl?: string }) =>
    request(STUDIO_SETTINGS_API.skills, SkillSchema, send("POST", input)),
  updateSkill: (skillId: string, input: SkillInput) =>
    request(STUDIO_SETTINGS_API.skill(skillId), SkillSchema, send("PUT", input)),
  deleteSkill: (skillId: string) =>
    request(STUDIO_SETTINGS_API.skill(skillId), Nothing, { method: "DELETE" }),
  importSkill: (url: string) =>
    request(STUDIO_SETTINGS_API.skillImport, SkillDraftSchema, send("POST", { url })),
  projectSettings: (projectId: string) =>
    request(STUDIO_SETTINGS_API.settings(projectId), ProjectSettingsSchema),
  saveProjectSettings: (projectId: string, update: ProjectSettingsUpdate) =>
    request(STUDIO_SETTINGS_API.settings(projectId), ProjectSettingsSchema, send("PATCH", update)),
  deleteProject: (projectId: string) =>
    request(STUDIO_SETTINGS_API.settings(projectId), Nothing, { method: "DELETE" }),
  unpublishAll: (projectId: string) =>
    request(STUDIO_SETTINGS_API.unpublish(projectId), UnpublishedSchema, send("POST", {})),
  views: (projectId: string) => request(STUDIO_SETTINGS_API.views(projectId), PageViewsSchema),
  analytics: (projectId: string) =>
    request(`/api/studio/projects/${encodeURIComponent(projectId)}/analytics`, AppAnalyticsSchema),
  bookmarks: (projectId: string) =>
    request(
      STUDIO_SETTINGS_API.bookmarks(projectId),
      z.object({ bookmarks: z.array(VersionBookmarkSchema) }),
    ),
  setBookmark: (projectId: string, versionId: string, name: string) =>
    request(
      STUDIO_SETTINGS_API.bookmark(projectId, versionId),
      VersionBookmarkSchema,
      send("PUT", { name }),
    ),
  removeBookmark: (projectId: string, versionId: string) =>
    request(STUDIO_SETTINGS_API.bookmark(projectId, versionId), Nothing, { method: "DELETE" }),
  plan: (projectId: string | null, text: string): Promise<SettingsResult<StudioPlanDraft>> =>
    request(
      projectId === null ? STUDIO_SETTINGS_API.plan : STUDIO_SETTINGS_API.projectPlan(projectId),
      StudioPlanDraftSchema,
      send("POST", { request: text }),
    ),
};

export type { PageViews, ProjectSettings, Skill, VersionBookmark, WorkspaceProfile };

export async function streamChat(
  projectId: string | null,
  body: { question: string; history: StudioChatTurn[]; versionId?: string },
  onEvent: (event: StudioChatEvent) => void,
  signal: AbortSignal,
): Promise<void> {
  let response: Response;
  try {
    response = await fetch(
      projectId === null ? STUDIO_SETTINGS_API.homeChat : STUDIO_SETTINGS_API.chat(projectId),
      { ...send("POST", body), signal, cache: "no-store" },
    );
  } catch {
    if (!signal.aborted) onEvent({ type: "refusal", message: NETWORK });
    return;
  }
  if (!response.ok || response.body === null) {
    const failure = ErrorSchema.safeParse(await response.json().catch(() => null));
    onEvent({
      type: "refusal",
      message: failure.success ? failure.data.error.message : "Studio could not answer just now.",
    });
    return;
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let cut = buffer.indexOf("\n\n");
    while (cut !== -1) {
      const frame = buffer.slice(0, cut);
      buffer = buffer.slice(cut + 2);
      const data = frame.split("\n").find((line) => line.startsWith("data: "));
      if (data !== undefined) {
        const parsed = StudioChatEventSchema.safeParse(JSON.parse(data.slice(6)) as unknown);
        if (parsed.success) onEvent(parsed.data);
      }
      cut = buffer.indexOf("\n\n");
    }
  }
}
