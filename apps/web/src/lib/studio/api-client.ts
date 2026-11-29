import {
  AttachmentUploadedSchema,
  BrowserProbeReportSchema,
  DraftPreviewSchema,
  EnhanceResponseSchema,
  MoveHeadRequestSchema,
  VersionFilesSchema,
  BranchProjectRequestSchema,
  ChangeStartedSchema,
  CreateChangeRequestSchema,
  CreateProjectRequestSchema,
  DatasetUploadedSchema,
  ProjectListSchema,
  ProjectStartedSchema,
  ProjectViewSchema,
  STUDIO_API,
  StudioApiErrorSchema,
  StudioVersionArtifactSchema,
  VersionViewSchema,
  type AttachmentUploaded,
  type BrowserProbe,
  type BrowserProbeReport,
  type DraftPreview,
  type EnhanceResponse,
  type VersionFiles,
  type ChangeStarted,
  type CreateChangeRequest,
  type CreateProjectRequest,
  type CsvUpload,
  type DatasetUploaded,
  type ProjectList,
  type ProjectStarted,
  type ProjectView,
  type StudioApiErrorCode,
  type StudioVersionArtifact,
  type VersionView,
} from "@delegate/studio";
import { z } from "zod";

export type StudioFetcher = (input: string, init?: RequestInit) => Promise<Response>;

export type ClientErrorCode = StudioApiErrorCode | "network" | "unexpected";

export interface StudioClientError {
  status: number;
  code: ClientErrorCode;
  message: string;
  issues: string[];
  retryAfterSeconds: number | null;
}

export type StudioResult<T> = { ok: true; data: T } | { ok: false; error: StudioClientError };

const NETWORK_MESSAGE = "Could not reach Delegate. Check your connection and try again.";

function retryAfter(response: Response): number | null {
  const value = Number.parseInt(response.headers.get("retry-after") ?? "", 10);
  return Number.isFinite(value) && value >= 0 ? value : null;
}

async function call<T>(
  fetcher: StudioFetcher,
  path: string,
  schema: z.ZodType<T>,
  init: RequestInit & { expect: number[] },
): Promise<StudioResult<T>> {
  const { expect, ...request } = init;
  let response: Response;
  try {
    response = await fetcher(path, { cache: "no-store", ...request });
  } catch {
    return {
      ok: false,
      error: {
        status: 0,
        code: "network",
        message: NETWORK_MESSAGE,
        issues: [],
        retryAfterSeconds: null,
      },
    };
  }
  const body: unknown = await response.json().catch(() => null);
  if (expect.includes(response.status)) {
    const parsed = schema.safeParse(body);
    if (parsed.success) return { ok: true, data: parsed.data };
    return {
      ok: false,
      error: {
        status: response.status,
        code: "unexpected",
        message: "The server sent a reply this page does not understand. Reload to try again.",
        issues: parsed.error.issues.slice(0, 5).map((issue) => issue.path.join(".")),
        retryAfterSeconds: null,
      },
    };
  }
  const failure = StudioApiErrorSchema.safeParse(body);
  return {
    ok: false,
    error: failure.success
      ? {
          status: response.status,
          code: failure.data.error.code,
          message: failure.data.error.message,
          issues: failure.data.error.issues ?? [],
          retryAfterSeconds: retryAfter(response),
        }
      : {
          status: response.status,
          code: "unexpected",
          message: `The server answered with an unexpected response (HTTP ${String(response.status)}).`,
          issues: [],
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

function invalid(message: string, issues: string[]): { ok: false; error: StudioClientError } {
  return {
    ok: false,
    error: { status: 0, code: "invalid_request", message, issues, retryAfterSeconds: null },
  };
}

export const BranchStartedSchema = z.object({ projectId: z.uuid(), runId: z.uuid() });
export type BranchStarted = z.infer<typeof BranchStartedSchema>;

const RunViewUsageSchema = z.object({
  view: z.object({
    totals: z.object({ inputTokens: z.number(), outputTokens: z.number() }),
    deliverable: z.object({ kind: z.string(), content: z.unknown() }).nullable(),
  }),
});

export interface RunUsage {
  tokens: number;
  artifact: StudioVersionArtifact | null;
}

export interface StudioClient {
  listProjects(): Promise<StudioResult<ProjectList>>;
  getProject(projectId: string): Promise<StudioResult<ProjectView>>;
  getVersion(projectId: string, versionId: string): Promise<StudioResult<VersionView>>;
  createProject(request: CreateProjectRequest): Promise<StudioResult<ProjectStarted>>;
  createChange(
    projectId: string,
    request: CreateChangeRequest,
  ): Promise<StudioResult<ChangeStarted>>;
  branchProject(projectId: string, versionId: string): Promise<StudioResult<BranchStarted>>;
  uploadDataset(projectId: string, csv: CsvUpload): Promise<StudioResult<DatasetUploaded>>;
  uploadAttachment(file: File): Promise<StudioResult<AttachmentUploaded>>;
  runUsage(runId: string): Promise<StudioResult<RunUsage>>;
  reportProbe(
    projectId: string,
    versionId: string,
    probe: BrowserProbe,
  ): Promise<StudioResult<BrowserProbeReport>>;
  moveHead(
    projectId: string,
    move: { versionId: string; expectedHeadId: string },
  ): Promise<StudioResult<ProjectView>>;
  draft(projectId: string, runId: string): Promise<StudioResult<DraftPreview>>;
  versionFiles(projectId: string, versionId: string): Promise<StudioResult<VersionFiles>>;
  enhance(text: string, projectId?: string): Promise<StudioResult<EnhanceResponse>>;
}

export function createStudioClient(
  fetcher: StudioFetcher = (input, init) => fetch(input, init),
): StudioClient {
  return {
    listProjects: () => call(fetcher, STUDIO_API.projects, ProjectListSchema, { expect: [200] }),
    getProject: (projectId) =>
      call(fetcher, STUDIO_API.project(projectId), ProjectViewSchema, { expect: [200] }),
    getVersion: (projectId, versionId) =>
      call(fetcher, STUDIO_API.version(projectId, versionId), VersionViewSchema, {
        expect: [200],
      }),
    createProject: (request) => {
      const parsed = CreateProjectRequestSchema.safeParse(request);
      if (!parsed.success)
        return Promise.resolve(
          invalid(
            "Describe what to build in at least three characters.",
            parsed.error.issues.map((issue) => issue.message),
          ),
        );
      return call(fetcher, STUDIO_API.projects, ProjectStartedSchema, {
        ...post(parsed.data),
        expect: [200, 201, 202],
      });
    },
    createChange: (projectId, request) => {
      const parsed = CreateChangeRequestSchema.safeParse(request);
      if (!parsed.success)
        return Promise.resolve(
          invalid(
            "This change cannot be sent as it is.",
            parsed.error.issues.map((issue) => issue.message),
          ),
        );
      return call(fetcher, STUDIO_API.changes(projectId), ChangeStartedSchema, {
        ...post(parsed.data),
        expect: [200, 201, 202],
      });
    },
    branchProject: (projectId, versionId) =>
      call(fetcher, STUDIO_API.branch(projectId), BranchStartedSchema, {
        ...post(BranchProjectRequestSchema.parse({ versionId })),
        expect: [200, 201, 202],
      }),
    uploadDataset: (projectId, csv) =>
      call(fetcher, STUDIO_API.datasets(projectId), DatasetUploadedSchema, {
        ...post(csv),
        expect: [200, 201],
      }),
    uploadAttachment: (file) => {
      const form = new FormData();
      form.set("file", file, file.name);
      return call(fetcher, STUDIO_API.attachments, AttachmentUploadedSchema, {
        method: "POST",
        body: form,
        expect: [201],
      });
    },
    reportProbe: (projectId, versionId, probe) =>
      call(fetcher, STUDIO_API.probe(projectId, versionId), BrowserProbeReportSchema, {
        ...post(probe),
        expect: [200],
      }),
    moveHead: (projectId, move) =>
      call(fetcher, STUDIO_API.head(projectId), ProjectViewSchema, {
        ...post(MoveHeadRequestSchema.parse(move)),
        expect: [200],
      }),
    draft: (projectId, runId) =>
      call(fetcher, STUDIO_API.draft(projectId, runId), DraftPreviewSchema, { expect: [200] }),
    versionFiles: (projectId, versionId) =>
      call(fetcher, STUDIO_API.files(projectId, versionId), VersionFilesSchema, {
        expect: [200],
      }),
    enhance: (text, projectId) =>
      call(fetcher, STUDIO_API.enhance, EnhanceResponseSchema, {
        ...post({ text, ...(projectId === undefined ? {} : { projectId }) }),
        expect: [200],
      }),
    runUsage: async (runId) => {
      const result = await call(fetcher, `/api/runs/${runId}?view=1`, RunViewUsageSchema, {
        expect: [200],
      });
      if (!result.ok) return result;
      const { totals, deliverable } = result.data.view;
      const artifact =
        deliverable === null ? null : StudioVersionArtifactSchema.safeParse(deliverable.content);
      return {
        ok: true,
        data: {
          tokens: totals.inputTokens + totals.outputTokens,
          artifact: artifact?.success === true ? artifact.data : null,
        },
      };
    },
  };
}
