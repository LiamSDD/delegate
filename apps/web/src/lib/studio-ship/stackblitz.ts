import { STACKBLITZ_RUN_URL, STACKBLITZ_TEMPLATE, type ProjectFile } from "@delegate/studio";

export type StackBlitzTemplate = "html" | "javascript";

export interface StackBlitzForm {
  action: typeof STACKBLITZ_RUN_URL;
  method: "post";
  target: "_blank";
  fields: Record<string, string>;
}

export const STACKBLITZ_FALLBACK_TEMPLATE: StackBlitzTemplate = "javascript";

export const STACKBLITZ_LIMITS = {
  files: 64,
  bytes: 1_572_864,
  title: 80,
  description: 200,
} as const;

const FIELD_PATH = /^(?!.*(?:^|\/)\.{1,2}(?:\/|$))[A-Za-z0-9][A-Za-z0-9._/-]{0,119}$/;

function oneLine(text: string, max: number): string {
  return text
    .replace(/\p{Cc}+/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

export const STACKBLITZ_SHIPPED_TEMPLATE: StackBlitzTemplate = STACKBLITZ_TEMPLATE;

export function stackblitzForm(
  files: readonly Pick<ProjectFile, "path" | "encoding" | "content">[],
  project: { title: string; description: string },
  template: StackBlitzTemplate = STACKBLITZ_SHIPPED_TEMPLATE,
): StackBlitzForm {
  const text = files.filter((file) => file.encoding === "utf8" && FIELD_PATH.test(file.path));
  if (!text.some((file) => file.path === "index.html"))
    throw new Error("A StackBlitz project needs index.html at its root");
  if (text.length > STACKBLITZ_LIMITS.files)
    throw new Error("Too many files for one StackBlitz form");
  const bytes = text.reduce(
    (sum, file) => sum + new TextEncoder().encode(file.content).byteLength,
    0,
  );
  if (bytes > STACKBLITZ_LIMITS.bytes) throw new Error("The project is too large for StackBlitz");
  const fields: Record<string, string> = {
    "project[title]": oneLine(project.title, STACKBLITZ_LIMITS.title) || "Delegate Studio site",
    "project[description]": oneLine(project.description, STACKBLITZ_LIMITS.description),
    "project[template]": template,
  };
  for (const file of text) fields[`project[files][${file.path}]`] = file.content;
  if (template === "javascript" && fields["project[files][index.js]"] === undefined)
    fields["project[files][index.js]"] = "";
  return { action: STACKBLITZ_RUN_URL, method: "post", target: "_blank", fields };
}
