import { type McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import {
  ArchetypeSchema,
  CsvUploadSchema,
  EMBED_LIMITS,
  STUDIO_COPY,
  STUDIO_LIMITS,
  type CheckSummary,
  type CsvUpload,
  type FileEntry,
  type GenerationMode,
  type Project,
  type Version,
  type VersionStatus,
} from "@delegate/studio";
import { z } from "zod";

import {
  type DelegateTool,
  defineTool,
  errorResult,
  type Guarded,
  registerTools,
  textResult,
} from "./define";

export interface StudioStarted {
  projectId: string;
  runId: string;
  studioUrl: string;
  runUrl: string;
}

export interface StudioProjectView {
  project: Project;
  head: (Version & { requirementsMet: number; requirementsTotal: number }) | null;
  versions: Pick<Version, "id" | "number" | "label" | "status" | "mode" | "createdAt">[];
  activeRunId: string | null;
  studioUrl: string;
}

export interface StudioFilesView {
  projectId: string;
  versionId: string;
  outputHash: string;
  status: VersionStatus;
  mode: GenerationMode;
  checks: CheckSummary | null;
  files: (FileEntry & { content: string })[];
}

export interface StudioEmbedRequest {
  projectId: string;
  origins: string[];
  deploymentUrl?: string;
}

export interface StudioEmbedCreated {
  embedId: string;
  kind: "static" | "deployment";
  status: "pending" | "active" | "revoked" | "blocked";
  snippet: string;
  origins: string[];
  studioUrl: string;
}

export interface StudioBackend {
  build(request: { brief: string; archetype?: string; csv?: CsvUpload }): Promise<StudioStarted>;
  change(request: { projectId: string; request: string }): Promise<StudioStarted>;
  getProject(projectId: string): Promise<StudioProjectView | null>;
  getFiles(projectId: string, versionId?: string): Promise<StudioFilesView | null>;
  embed?: (request: StudioEmbedRequest) => Promise<StudioEmbedCreated>;
}

export const STUDIO_TOOL_NAMES = [
  "studio_build",
  "studio_change",
  "studio_get",
  "studio_files",
  "studio_embed",
] as const;

const FILES_MAX_CHARS = 200_000;

function embedNext(created: StudioEmbedCreated): string {
  if (created.kind === "deployment")
    return `Paste the snippet into each listed site. It frames your deployment on ${String(created.origins.length)} site(s); Delegate does not check what the deployment serves.`;
  return `Delegate is scanning the exact files. The owner must approve them in Studio (${created.studioUrl}); nothing shows on the listed sites until then. Paste the snippet into each listed site now or later.`;
}

const ProjectIdShape = {
  projectId: z.uuid().describe("The project id returned by studio_build"),
};

function studioEmbedTool(
  embed: NonNullable<StudioBackend["embed"]>,
  guarded: Guarded,
): DelegateTool {
  return defineTool({
    name: "studio_embed",
    title: "Embed a Studio build on your sites",
    description: `Creates an embed of a Studio project for up to ${String(EMBED_LIMITS.maxOrigins)} https sites and returns the one script tag to paste into them. A static build is pinned to its head version, scanned, and shown only after the owner approves the exact files in Studio. With deploymentUrl it frames the owner's own https deployment of a server build instead; passing it confirms the deployment is theirs and that Delegate does not check what it serves.`,
    shape: {
      ...ProjectIdShape,
      origins: z
        .array(z.string().max(300))
        .min(1)
        .max(EMBED_LIMITS.maxOrigins)
        .describe(
          "The sites that may show the embed, as https origins such as https://www.example.com",
        ),
      deploymentUrl: z
        .url({ protocol: /^https$/ })
        .max(2048)
        .optional()
        .describe("Optional: the https address of the owner's own deployment of a server build"),
    },
    handler: ({ projectId, origins, deploymentUrl }) =>
      guarded(async () => {
        const created = await embed({
          projectId,
          origins,
          ...(deploymentUrl === undefined ? {} : { deploymentUrl }),
        });
        return textResult({
          embedId: created.embedId,
          status: created.status,
          snippet: created.snippet,
          next: embedNext(created),
        });
      }),
  });
}

export function studioTools(studio: StudioBackend, guarded: Guarded): DelegateTool[] {
  const embed = studio.embed;
  return [
    defineTool({
      name: "studio_build",
      title: "Build a website or web app",
      description: `Describe a website or browser-only web app (a landing page, a docs site, a tracker, a dashboard for a CSV) and Delegate Studio builds it as a governed run: a scaffold first, then one checked, immutable version. ${STUDIO_COPY.outOfScope} Returns the project id and the Studio URL with the live preview.`,
      shape: {
        brief: z
          .string()
          .trim()
          .min(3)
          .max(STUDIO_LIMITS.briefChars)
          .describe("What to build, in plain language"),
        archetype: ArchetypeSchema.optional().describe(
          "Optional: force the kind of project instead of detecting it",
        ),
        csv: CsvUploadSchema.optional().describe(
          "Optional: one CSV file as text (up to 256 KB, 2,000 rows, 24 columns) for a dashboard. It is parsed into a typed table on the server; formulas are never run.",
        ),
      },
      handler: ({ brief, archetype, csv }) =>
        guarded(async () => {
          const started = await studio.build({
            brief,
            ...(archetype === undefined ? {} : { archetype }),
            ...(csv === undefined ? {} : { csv }),
          });
          return textResult({
            ...started,
            next: "Call wait_for_run with runId, then studio_get with projectId.",
          });
        }),
    }),
    defineTool({
      name: "studio_change",
      title: "Change a Studio project",
      description:
        "Ask for a change to a Studio project in plain language. The change is a new run that produces the next immutable version; the previous versions stay available.",
      shape: {
        ...ProjectIdShape,
        request: z.string().trim().min(1).max(STUDIO_LIMITS.changeRequestChars),
      },
      handler: ({ projectId, request }) =>
        guarded(async () => {
          const started = await studio.change({ projectId, request });
          return textResult({ ...started, next: "Call wait_for_run with runId, then studio_get." });
        }),
    }),
    defineTool({
      name: "studio_get",
      title: "Get a Studio project",
      description:
        "A Studio project with its head version (how it was generated, its check summary, requirement coverage) and its version history.",
      shape: ProjectIdShape,
      annotations: { readOnlyHint: true },
      handler: ({ projectId }) =>
        guarded(async () => {
          const view = await studio.getProject(projectId);
          return view === null
            ? errorResult("No Studio project with that id is visible to this token.")
            : textResult(view);
        }),
    }),
    ...(embed === undefined ? [] : [studioEmbedTool(embed, guarded)]),
    defineTool({
      name: "studio_files",
      title: "Get the files of a Studio version",
      description:
        "The exact files of one version (the head version by default) with their SHA-256 hashes, the bytes the checks ran on. Use it to write a verified project into a local repository.",
      shape: { ...ProjectIdShape, versionId: z.uuid().optional() },
      annotations: { readOnlyHint: true },
      handler: ({ projectId, versionId }) =>
        guarded(async () => {
          const files = await studio.getFiles(projectId, versionId);
          if (files === null)
            return errorResult("No such Studio version is visible to this token.");
          const text = JSON.stringify(files, null, 2);
          return text.length <= FILES_MAX_CHARS
            ? { content: [{ type: "text", text }] }
            : textResult({
                ...files,
                files: files.files.map(({ content: _content, ...entry }) => entry),
                note: "The file contents are too large for one tool result; download the zip from the Studio URL.",
              });
        }),
    }),
  ];
}

export function registerStudioTools(
  server: McpServer,
  studio: StudioBackend,
  guarded: Guarded,
): void {
  registerTools(server, studioTools(studio, guarded));
}
