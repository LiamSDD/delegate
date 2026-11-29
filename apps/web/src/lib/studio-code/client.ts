import {
  CODE_LIMITS_BYOK,
  CodeFileSchemaFor,
  CodeFileSourceSchema,
  CodeProjectSchema,
  CodeTemplateIdSchema,
  CodeVersionSchema,
  SandboxTierSchema,
  SandboxUsageSchema,
  type CodeTemplateId,
} from "@delegate/studio";
import { z } from "zod";

import { CodeThreadEntrySchema } from "./thread";

export const CODE_API = {
  projects: "/api/studio/code/projects",
  project: (projectId: string) => `/api/studio/code/projects/${projectId}`,
  version: (projectId: string, versionId: string) =>
    `/api/studio/code/projects/${projectId}/versions/${versionId}`,
  changes: (projectId: string) => `/api/studio/code/projects/${projectId}/changes`,
  export: (projectId: string, versionId: string) =>
    `/api/studio/code/projects/${projectId}/export?versionId=${versionId}`,
  usage: "/api/studio/code/usage",
  cancel: (runId: string) => `/api/runs/${runId}/cancel`,
} as const;

export const SourcedCodeFileSchema = CodeFileSchemaFor(CODE_LIMITS_BYOK).extend({
  source: CodeFileSourceSchema,
});
export type SourcedCodeFile = z.infer<typeof SourcedCodeFileSchema>;

export const CODE_OUTPUT_KINDS = ["static", "server", "package", "extension"] as const;
export type CodeOutputKind = (typeof CODE_OUTPUT_KINDS)[number];

export const CodeVersionFilesSchema = z.object({
  version: CodeVersionSchema,
  files: z.array(SourcedCodeFileSchema).max(CODE_LIMITS_BYOK.files),
});
export type CodeVersionFiles = z.infer<typeof CodeVersionFilesSchema>;

export const CodeWorkspaceSchema = z.object({
  project: CodeProjectSchema,
  head: CodeVersionFilesSchema.nullable(),
  versions: z.array(CodeVersionSchema).max(40),
  thread: z.array(CodeThreadEntrySchema).max(40),
  preview: z
    .object({ versionId: z.uuid(), path: z.string().startsWith("/"), expiresAt: z.string() })
    .nullable(),
  template: z
    .object({ id: CodeTemplateIdSchema, version: z.string(), output: z.enum(CODE_OUTPUT_KINDS) })
    .nullable(),
  tier: SandboxTierSchema,
  quota: z.string().nullable(),
  usage: SandboxUsageSchema,
});
export type CodeWorkspace = z.infer<typeof CodeWorkspaceSchema>;

export const CodeTemplateOptionSchema = z.object({
  id: CodeTemplateIdSchema,
  output: z.enum(CODE_OUTPUT_KINDS),
  preview: z.enum(["here", "server", "none"]),
});
export type CodeTemplateOption = z.infer<typeof CodeTemplateOptionSchema>;

export const CodeUsageSchema = z.object({
  usage: SandboxUsageSchema.nullable(),
  message: z.string().nullable(),
  templates: z.array(CodeTemplateOptionSchema).max(12).optional(),
});
export type CodeUsage = z.infer<typeof CodeUsageSchema>;

const StartedSchema = z.object({ projectId: z.uuid(), runId: z.uuid() });

const ErrorSchema = z.object({
  error: z.object({ code: z.string(), message: z.string() }),
  fallback: z.object({ tier: z.literal("kit"), message: z.string() }).optional(),
});

export interface CodeFailure {
  status: number;
  code: string;
  message: string;
  kit: boolean;
  retryAfterSeconds: number | null;
}

export type CodeResult<T> = { ok: true; data: T } | { ok: false; error: CodeFailure };

const OFFLINE: CodeFailure = {
  status: 0,
  code: "network",
  message: "Delegate could not be reached. Check your connection and try again.",
  kit: false,
  retryAfterSeconds: null,
};

function retryAfter(response: Response): number | null {
  const value = Number.parseInt(response.headers.get("retry-after") ?? "", 10);
  return Number.isFinite(value) && value > 0 ? value : null;
}

export async function codeCall<T>(
  url: string,
  schema: z.ZodType<T>,
  init: RequestInit = {},
): Promise<CodeResult<T>> {
  let response: Response;
  try {
    response = await fetch(url, { credentials: "same-origin", cache: "no-store", ...init });
  } catch {
    return { ok: false, error: OFFLINE };
  }
  const body: unknown = await response.json().catch(() => null);
  if (response.ok) {
    const parsed = schema.safeParse(body);
    if (parsed.success) return { ok: true, data: parsed.data };
    return {
      ok: false,
      error: {
        status: response.status,
        code: "invalid_response",
        message: "Delegate answered in a shape this page does not understand. Reload the page.",
        kit: false,
        retryAfterSeconds: null,
      },
    };
  }
  const refused = ErrorSchema.safeParse(body);
  return {
    ok: false,
    error: {
      status: response.status,
      code: refused.success ? refused.data.error.code : "error",
      message: refused.success
        ? refused.data.error.message
        : "Something went wrong on Delegate's side. Try again in a moment.",
      kit: refused.success && refused.data.fallback !== undefined,
      retryAfterSeconds: retryAfter(response),
    },
  };
}

function post(body: unknown): RequestInit {
  return {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  };
}

export const codeClient = {
  workspace: (projectId: string) => codeCall(CODE_API.project(projectId), CodeWorkspaceSchema),
  version: (projectId: string, versionId: string) =>
    codeCall(CODE_API.version(projectId, versionId), CodeVersionFilesSchema),
  usage: () => codeCall(CODE_API.usage, CodeUsageSchema),
  create: (input: { brief: string; templateId: CodeTemplateId }) =>
    codeCall(CODE_API.projects, StartedSchema, post(input)),
  change: (projectId: string, input: { request: string; parentVersionId: string }) =>
    codeCall(CODE_API.changes(projectId), StartedSchema, post(input)),
};
