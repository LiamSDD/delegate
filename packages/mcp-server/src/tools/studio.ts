import { type McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { type CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import {
  ArchetypeSchema,
  CsvUploadSchema,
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

export interface StudioBackend {
  build(request: { brief: string; archetype?: string; csv?: CsvUpload }): Promise<StudioStarted>;
  change(request: { projectId: string; request: string }): Promise<StudioStarted>;
  getProject(projectId: string): Promise<StudioProjectView | null>;
  getFiles(projectId: string, versionId?: string): Promise<StudioFilesView | null>;
}

export const STUDIO_TOOL_NAMES = [
  "studio_build",
  "studio_change",
  "studio_get",
  "studio_files",
] as const;

const FILES_MAX_CHARS = 200_000;

function json(value: unknown): CallToolResult {
  return { content: [{ type: "text", text: JSON.stringify(value, null, 2) }] };
}

function failure(message: string): CallToolResult {
  return { content: [{ type: "text", text: message }], isError: true };
}

const ProjectIdShape = {
  projectId: z.uuid().describe("The project id returned by studio_build"),
};

export function registerStudioTools(
  server: McpServer,
  studio: StudioBackend,
  guarded: (action: () => Promise<CallToolResult>) => Promise<CallToolResult>,
): void {
  server.registerTool(
    "studio_build",
    {
      title: "Build a website or web app",
      description: `Describe a website or browser-only web app (a landing page, a docs site, a tracker, a dashboard for a CSV) and Delegate Studio builds it as a governed run: a scaffold first, then one checked, immutable version. ${STUDIO_COPY.outOfScope} Returns the project id and the Studio URL with the live preview.`,
      inputSchema: {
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
    },
    ({ brief, archetype, csv }) =>
      guarded(async () => {
        const started = await studio.build({
          brief,
          ...(archetype === undefined ? {} : { archetype }),
          ...(csv === undefined ? {} : { csv }),
        });
        return json({
          ...started,
          next: "Call wait_for_run with runId, then studio_get with projectId.",
        });
      }),
  );

  server.registerTool(
    "studio_change",
    {
      title: "Change a Studio project",
      description:
        "Ask for a change to a Studio project in plain language. The change is a new run that produces the next immutable version; the previous versions stay available.",
      inputSchema: {
        ...ProjectIdShape,
        request: z.string().trim().min(1).max(STUDIO_LIMITS.changeRequestChars),
      },
    },
    ({ projectId, request }) =>
      guarded(async () => {
        const started = await studio.change({ projectId, request });
        return json({ ...started, next: "Call wait_for_run with runId, then studio_get." });
      }),
  );

  server.registerTool(
    "studio_get",
    {
      title: "Get a Studio project",
      description:
        "A Studio project with its head version (how it was generated, its check summary, requirement coverage) and its version history.",
      inputSchema: ProjectIdShape,
      annotations: { readOnlyHint: true },
    },
    ({ projectId }) =>
      guarded(async () => {
        const view = await studio.getProject(projectId);
        return view === null
          ? failure("No Studio project with that id is visible to this token.")
          : json(view);
      }),
  );

  server.registerTool(
    "studio_files",
    {
      title: "Get the files of a Studio version",
      description:
        "The exact files of one version (the head version by default) with their SHA-256 hashes, the bytes the checks ran on. Use it to write a verified project into a local repository.",
      inputSchema: { ...ProjectIdShape, versionId: z.uuid().optional() },
      annotations: { readOnlyHint: true },
    },
    ({ projectId, versionId }) =>
      guarded(async () => {
        const files = await studio.getFiles(projectId, versionId);
        if (files === null) return failure("No such Studio version is visible to this token.");
        const text = JSON.stringify(files, null, 2);
        return text.length <= FILES_MAX_CHARS
          ? { content: [{ type: "text", text }] }
          : json({
              ...files,
              files: files.files.map(({ content: _content, ...entry }) => entry),
              note: "The file contents are too large for one tool result; download the zip from the Studio URL.",
            });
      }),
  );
}
