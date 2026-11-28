export const STUDIO_PROMPT_FILES = {
  studioBrief: "studio.brief.v1.md",
  studioCompose: "studio.compose.v1.md",
  studioFill: "studio.fill.v1.md",
  studioFix: "studio.fix.v1.md",
  studioEdit: "studio.edit.v1.md",
} as const;

export type StudioPromptKey = keyof typeof STUDIO_PROMPT_FILES;
