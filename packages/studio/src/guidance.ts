import { z } from "zod";

import { STUDIO_LIMITS } from "./limits";

export const STUDIO_PROMPT_MODES = ["build", "chat", "plan"] as const;
export const StudioPromptModeSchema = z.enum(STUDIO_PROMPT_MODES);
export type StudioPromptMode = z.infer<typeof StudioPromptModeSchema>;

export function nextPromptMode(mode: StudioPromptMode): StudioPromptMode {
  const index = STUDIO_PROMPT_MODES.indexOf(mode);
  return STUDIO_PROMPT_MODES[(index + 1) % STUDIO_PROMPT_MODES.length] ?? "build";
}

export const GUIDANCE_LIMITS = {
  instructionsChars: 4_000,
  skillBodyChars: 4_000,
  skillDescriptionChars: 200,
  skillTriggers: 8,
  triggerChars: 40,
  skillsPerPrompt: 3,
  skillsPerWorkspace: 50,
  importBytes: 64 * 1024,
  descriptionChars: 500,
  bookmarkNameChars: 60,
} as const;

export const SkillNameSchema = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9][a-z0-9-]{0,39}$/, {
    error: "Use 1 to 40 lower-case letters, digits or dashes, starting with a letter or digit.",
  });

export const AppliedSkillSchema = z.strictObject({
  name: SkillNameSchema,
  body: z.string().trim().min(1).max(GUIDANCE_LIMITS.skillBodyChars),
  how: z.enum(["slash", "trigger"]),
});
export type AppliedSkill = z.infer<typeof AppliedSkillSchema>;

export const StudioGuidanceSchema = z.strictObject({
  workspace: z.string().trim().min(1).max(GUIDANCE_LIMITS.instructionsChars).optional(),
  project: z.string().trim().min(1).max(GUIDANCE_LIMITS.instructionsChars).optional(),
  skills: z.array(AppliedSkillSchema).max(GUIDANCE_LIMITS.skillsPerPrompt).optional(),
});
export type StudioGuidance = z.infer<typeof StudioGuidanceSchema>;

export function hasGuidance(guidance: StudioGuidance | undefined): guidance is StudioGuidance {
  return (
    guidance !== undefined &&
    (guidance.workspace !== undefined ||
      guidance.project !== undefined ||
      (guidance.skills?.length ?? 0) > 0)
  );
}

export const PLAN_LIMITS = {
  textChars: 300,
  summaryChars: 600,
  pages: 8,
  sections: 10,
  data: 6,
  fields: 12,
  integrations: 6,
  steps: 12,
} as const;

const planText = z.string().trim().min(1).max(PLAN_LIMITS.textChars);

export const StudioPlanSchema = z.strictObject({
  title: z.string().trim().min(1).max(80),
  summary: z.string().trim().min(1).max(PLAN_LIMITS.summaryChars),
  pages: z
    .array(
      z.strictObject({
        title: z.string().trim().min(1).max(60),
        purpose: planText,
        sections: z.array(planText).min(1).max(PLAN_LIMITS.sections),
      }),
    )
    .min(1)
    .max(PLAN_LIMITS.pages),
  data: z
    .array(
      z.strictObject({
        name: z.string().trim().min(1).max(60),
        fields: z.array(z.string().trim().min(1).max(60)).min(1).max(PLAN_LIMITS.fields),
      }),
    )
    .max(PLAN_LIMITS.data),
  integrations: z
    .array(z.strictObject({ name: z.string().trim().min(1).max(60), purpose: planText }))
    .max(PLAN_LIMITS.integrations),
  steps: z.array(planText).min(1).max(PLAN_LIMITS.steps),
});
export type StudioPlan = z.infer<typeof StudioPlanSchema>;

export function planBrief(plan: StudioPlan): string {
  const pages = plan.pages.map((page) => page.title).join(", ");
  return `${plan.title}: ${plan.summary} Pages: ${pages}.`.slice(0, STUDIO_LIMITS.briefChars);
}

export const STUDIO_CHAT_LIMITS = {
  questionChars: 2_000,
  answerChars: 6_000,
  history: 8,
  historyChars: 2_000,
} as const;

export const StudioChatTurnSchema = z.strictObject({
  role: z.enum(["visitor", "studio"]),
  text: z.string().trim().min(1).max(STUDIO_CHAT_LIMITS.historyChars),
});
export type StudioChatTurn = z.infer<typeof StudioChatTurnSchema>;

export const StudioChatRequestSchema = z.strictObject({
  question: z.string().trim().min(1).max(STUDIO_CHAT_LIMITS.questionChars),
  history: z.array(StudioChatTurnSchema).max(STUDIO_CHAT_LIMITS.history).default([]),
  versionId: z.uuid().optional(),
});
export type StudioChatRequest = z.input<typeof StudioChatRequestSchema>;

export const ServedBySchema = z.strictObject({
  provider: z.string().min(1).max(80),
  model: z.string().min(1).max(200),
});
export type ServedBy = z.infer<typeof ServedBySchema>;

export const StudioChatEventSchema = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("delta"),
    text: z.string().max(STUDIO_CHAT_LIMITS.answerChars),
  }),
  z.strictObject({
    type: z.literal("done"),
    answer: z.string().max(STUDIO_CHAT_LIMITS.answerChars),
    servedBy: ServedBySchema,
    skills: z.array(SkillNameSchema).max(GUIDANCE_LIMITS.skillsPerPrompt),
  }),
  z.strictObject({ type: z.literal("refusal"), message: z.string().min(1).max(500) }),
]);
export type StudioChatEvent = z.infer<typeof StudioChatEventSchema>;

export const StudioPlanRequestSchema = z.strictObject({
  request: z.string().trim().min(3).max(STUDIO_LIMITS.briefChars),
});
export type StudioPlanRequest = z.infer<typeof StudioPlanRequestSchema>;

export const StudioPlanDraftSchema = z.strictObject({
  plan: StudioPlanSchema,
  servedBy: ServedBySchema,
  skills: z.array(SkillNameSchema).max(GUIDANCE_LIMITS.skillsPerPrompt),
});
export type StudioPlanDraft = z.infer<typeof StudioPlanDraftSchema>;

export const PROJECT_CATEGORIES = [
  "business",
  "personal",
  "portfolio",
  "internal-tool",
  "community",
  "education",
  "events",
  "other",
] as const;
export const ProjectCategorySchema = z.enum(PROJECT_CATEGORIES);
export type ProjectCategory = z.infer<typeof ProjectCategorySchema>;

export const LINK_VISIBILITIES = ["anyone", "paused"] as const;
export const LinkVisibilitySchema = z.enum(LINK_VISIBILITIES);
export type LinkVisibility = z.infer<typeof LinkVisibilitySchema>;

export const ProjectSettingsSchema = z.strictObject({
  projectId: z.uuid(),
  tier: z.enum(["kit", "code"]),
  name: z.string().trim().min(1).max(80),
  description: z.string().max(GUIDANCE_LIMITS.descriptionChars),
  category: ProjectCategorySchema,
  instructions: z.string().max(GUIDANCE_LIMITS.instructionsChars),
  linkVisibility: LinkVisibilitySchema,
  analytics: z.boolean(),
  updatedAt: z.iso.datetime().nullable(),
});
export type ProjectSettings = z.infer<typeof ProjectSettingsSchema>;

export const ProjectSettingsUpdateSchema = z.strictObject({
  name: z.string().trim().min(1).max(80).optional(),
  description: z.string().trim().max(GUIDANCE_LIMITS.descriptionChars).optional(),
  category: ProjectCategorySchema.optional(),
  instructions: z.string().trim().max(GUIDANCE_LIMITS.instructionsChars).optional(),
  linkVisibility: LinkVisibilitySchema.optional(),
  analytics: z.boolean().optional(),
});
export type ProjectSettingsUpdate = z.infer<typeof ProjectSettingsUpdateSchema>;

export const PageViewDaySchema = z.strictObject({
  day: z.iso.date(),
  views: z.number().int().nonnegative(),
});
export type PageViewDay = z.infer<typeof PageViewDaySchema>;

export const PageViewsSchema = z.strictObject({
  days: z.array(PageViewDaySchema).max(90),
  total: z.number().int().nonnegative(),
});
export type PageViews = z.infer<typeof PageViewsSchema>;

export const VersionBookmarkSchema = z.strictObject({
  versionId: z.uuid(),
  name: z.string().trim().min(1).max(GUIDANCE_LIMITS.bookmarkNameChars),
  createdAt: z.iso.datetime(),
});
export type VersionBookmark = z.infer<typeof VersionBookmarkSchema>;

export const VersionBookmarkRequestSchema = z.strictObject({
  name: z.string().trim().min(1).max(GUIDANCE_LIMITS.bookmarkNameChars),
});

export const SkillSchema = z.strictObject({
  id: z.uuid(),
  name: SkillNameSchema,
  description: z.string().max(GUIDANCE_LIMITS.skillDescriptionChars),
  triggers: z
    .array(z.string().trim().toLowerCase().min(2).max(GUIDANCE_LIMITS.triggerChars))
    .max(GUIDANCE_LIMITS.skillTriggers),
  body: z.string().trim().min(1).max(GUIDANCE_LIMITS.skillBodyChars),
  source: z.enum(["manual", "url"]),
  sourceUrl: z.url().max(2048).nullable(),
  updatedAt: z.iso.datetime(),
});
export type Skill = z.infer<typeof SkillSchema>;

export const SkillInputSchema = z.strictObject({
  name: SkillNameSchema,
  description: z.string().trim().max(GUIDANCE_LIMITS.skillDescriptionChars).default(""),
  triggers: z
    .array(z.string().trim().toLowerCase().min(2).max(GUIDANCE_LIMITS.triggerChars))
    .max(GUIDANCE_LIMITS.skillTriggers)
    .default([]),
  body: z.string().trim().min(1).max(GUIDANCE_LIMITS.skillBodyChars),
});
export type SkillInput = z.input<typeof SkillInputSchema>;

export const SkillImportRequestSchema = z.strictObject({
  url: z.url({ protocol: /^https$/ }).max(2048),
  name: SkillNameSchema.optional(),
});

export const WorkspaceProfileSchema = z.strictObject({
  workspaceId: z.uuid(),
  name: z.string().trim().min(1).max(80),
  instructions: z.string().max(GUIDANCE_LIMITS.instructionsChars),
});
export type WorkspaceProfile = z.infer<typeof WorkspaceProfileSchema>;

export const WorkspaceProfileUpdateSchema = z.strictObject({
  name: z.string().trim().min(1).max(80).optional(),
  instructions: z.string().trim().max(GUIDANCE_LIMITS.instructionsChars).optional(),
});
export type WorkspaceProfileUpdate = z.infer<typeof WorkspaceProfileUpdateSchema>;

const SLASH = /(^|\s)\/([a-z0-9][a-z0-9-]{0,39})(?=$|[\s.,;:!?])/g;

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function mentionsTrigger(text: string, trigger: string): boolean {
  return new RegExp(`(^|[^\\p{L}\\p{N}])${escapeRegExp(trigger)}($|[^\\p{L}\\p{N}])`, "iu").test(
    text,
  );
}

export interface SkillMatch {
  text: string;
  skills: AppliedSkill[];
}

export function slashQuery(text: string, caret: number): string | null {
  const before = text.slice(0, caret);
  const match = /(^|\s)\/([a-z0-9-]{0,40})$/.exec(before);
  return match === null ? null : (match[2] ?? "");
}

export function applySkills(
  text: string,
  skills: readonly Pick<Skill, "name" | "body" | "triggers">[],
): SkillMatch {
  const byName = new Map(skills.map((skill) => [skill.name, skill]));
  const applied: AppliedSkill[] = [];
  const seen = new Set<string>();
  const take = (skill: Pick<Skill, "name" | "body">, how: AppliedSkill["how"]) => {
    if (seen.has(skill.name) || applied.length >= GUIDANCE_LIMITS.skillsPerPrompt) return;
    seen.add(skill.name);
    applied.push({ name: skill.name, body: skill.body, how });
  };
  const stripped = text
    .replace(SLASH, (whole, lead: string, name: string) => {
      const skill = byName.get(name);
      if (skill === undefined) return whole;
      take(skill, "slash");
      return lead;
    })
    .replace(/[ \t]{2,}/g, " ")
    .trim();
  for (const skill of skills)
    if (skill.triggers.some((trigger) => mentionsTrigger(stripped, trigger)))
      take(skill, "trigger");
  return { text: stripped === "" ? text.trim() : stripped, skills: applied };
}

export function composeGuidance(input: {
  workspaceInstructions: string;
  projectInstructions: string;
  skills: readonly AppliedSkill[];
}): StudioGuidance | undefined {
  const workspace = input.workspaceInstructions.trim();
  const project = input.projectInstructions.trim();
  const guidance = StudioGuidanceSchema.parse({
    ...(workspace === "" ? {} : { workspace }),
    ...(project === "" ? {} : { project }),
    ...(input.skills.length === 0 ? {} : { skills: input.skills }),
  });
  return hasGuidance(guidance) ? guidance : undefined;
}

export const STUDIO_SETTINGS_API = {
  chat: (projectId: string) => `/api/studio/projects/${projectId}/chat`,
  homeChat: "/api/studio/chat",
  plan: "/api/studio/plan",
  projectPlan: (projectId: string) => `/api/studio/projects/${projectId}/plan`,
  settings: (projectId: string) => `/api/studio/projects/${projectId}/settings`,
  unpublish: (projectId: string) => `/api/studio/projects/${projectId}/unpublish`,
  views: (projectId: string) => `/api/studio/projects/${projectId}/views`,
  bookmarks: (projectId: string) => `/api/studio/projects/${projectId}/bookmarks`,
  bookmark: (projectId: string, versionId: string) =>
    `/api/studio/projects/${projectId}/bookmarks/${versionId}`,
  workspace: "/api/settings/workspace",
  skills: "/api/settings/workspace/skills",
  skill: (skillId: string) => `/api/settings/workspace/skills/${skillId}`,
  skillImport: "/api/settings/workspace/skills/import",
  workspaceExport: "/api/settings/workspace/export",
} as const;
