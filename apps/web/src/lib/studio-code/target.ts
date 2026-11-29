import { CODE_LIMITS, pickTemplate, type CodeTemplateId, type ProjectSpec } from "@delegate/studio";

import type { CodeTemplateOption } from "./client";

export type BuildTarget = "site" | "code";

export interface CodePick {
  templateId: CodeTemplateId;
  reason: string;
  automatic: boolean;
}

export function codePickFor(
  brief: string,
  templates: readonly CodeTemplateOption[],
  chosen: CodeTemplateId | null,
): CodePick | null {
  const allowed = templates.map((template) => template.id);
  if (allowed.length === 0) return null;
  if (chosen !== null && allowed.includes(chosen))
    return { templateId: chosen, reason: "chosen by you", automatic: false };
  const picked = pickTemplate({ brief }, allowed);
  return { templateId: picked.templateId, reason: picked.reason, automatic: true };
}

export function needsCode(
  brief: string,
  templates: readonly CodeTemplateOption[],
): CodePick | null {
  if (brief.trim().length < 3) return null;
  const pick = codePickFor(brief, templates, null);
  return pick === null || pick.templateId === "vite-react" ? null : pick;
}

function sentence(text: string): string {
  const trimmed = text.trim().replace(/[.\s]+$/, "");
  return trimmed === "" ? "" : `${trimmed}.`;
}

export function codeBriefFromSpec(
  spec: Pick<ProjectSpec, "name" | "requirements" | "unsupported">,
): string {
  const parts = [
    sentence(spec.name),
    ...spec.requirements.map((entry) => sentence(entry.text)),
    ...spec.unsupported.map((entry) => sentence(entry.text)),
  ].filter((part) => part !== "");
  const unique = [...new Set(parts)].join(" ");
  return unique.length <= CODE_LIMITS.briefChars
    ? unique
    : `${unique.slice(0, CODE_LIMITS.briefChars - 1).trimEnd()}…`;
}
