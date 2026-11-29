import {
  contentPath,
  decideContentRequest,
  decideHostedRender,
  hostedBasePath,
  loadDatasetTables,
  previewBasePath,
  PUBLICATION_SLUG_PATTERN,
  quotaLimit,
  retryAfterSeconds,
  servedFiles,
  sharePath,
  STUDIO_COPY,
  STUDIO_QUOTAS,
  studioContentHeaders,
  type CompileResult,
  type ContentKind,
  type DatasetTables,
  type PreviewClaims,
  type PreviewTokens,
  type ProjectCompiler,
  type ProjectFile,
  type ProjectSpec,
  type PublicStudioReader,
  type PublishGate,
  type QuotaStore,
  type SpecChecker,
  type StudioStore,
} from "@delegate/studio";

export const CONTENT_TEXT = "text/plain; charset=utf-8" as const;

export const CONTENT_GUARDS = [
  "served",
  "served_rechecked",
  "flag",
  "method",
  "path",
  "destination",
  "framing",
  "token",
  "version",
  "dataset",
  "compile",
  "file",
  "publication",
  "quota",
  "withheld",
  "unavailable",
] as const;
export type ContentGuard = (typeof CONTENT_GUARDS)[number];

export const CONTENT_MESSAGES = {
  flag: STUDIO_COPY.notAvailable.title,
  method: "Studio content is read-only: only GET and HEAD are answered here.",
  path: "There is no file at this address.",
  destination:
    "Studio content is only shown inside the Studio preview frame, and its scripts and styles only load from that frame.",
  token:
    "This preview link has expired or is not valid. Reopen the project in Studio to get a fresh one.",
  version: "This preview is not available. Reopen the project in Studio.",
  dataset:
    "This version shows data that could not be loaded. Upload the CSV again from the Data tab to show it.",
  compile:
    "The current Studio kit could not render this version. Ask for a change or restore another version.",
  file: "This file is not part of the preview.",
  hostedMissing:
    "This shared page is not available. The link may have expired, been removed by its author or been taken down.",
  quota: "This shared page has had as many views as one day allows. Try again tomorrow.",
  unavailable: "Studio could not load this right now. Try again in a moment.",
} as const;

export type ContentOutcome =
  | {
      type: "file";
      status: 200;
      guard: "served" | "served_rechecked";
      kind: ContentKind;
      file: ProjectFile;
    }
  | { type: "redirect"; status: 303; guard: "framing"; location: string }
  | {
      type: "refusal";
      status: 403 | 404 | 405 | 429 | 500 | 503;
      guard: Exclude<ContentGuard, "served" | "served_rechecked">;
      message: string;
      retryAfterSeconds?: number;
    };

export interface ContentRequest {
  method: string;
  secFetchDest: string | null;
  segments: readonly string[] | undefined;
}

export interface PreviewContentParts {
  tokens: PreviewTokens;
  store(session: { userId: string; workspaceId: string }): StudioStore | Promise<StudioStore>;
  compiler(): ProjectCompiler;
  now(): Date;
  draft?(claims: PreviewClaims, store: StudioStore): Promise<ProjectSpec | null>;
}

export interface HostedContentParts {
  reader(): PublicStudioReader | Promise<PublicStudioReader>;
  quotas(): QuotaStore | Promise<QuotaStore>;
  compiler(): ProjectCompiler;
  checker(compiler: ProjectCompiler): SpecChecker;
  gate(): PublishGate;
  now(): Date;
}

type Refusal = Extract<ContentOutcome, { type: "refusal" }>;

function refuse(
  status: Refusal["status"],
  guard: Refusal["guard"],
  message: string = CONTENT_MESSAGES[guard as keyof typeof CONTENT_MESSAGES],
): Refusal {
  return { type: "refusal", status, guard, message };
}

const HTML = "text/html; charset=utf-8";
const ASSET_MEDIA: Readonly<Record<string, string>> = {
  script: "text/javascript; charset=utf-8",
  style: "text/css; charset=utf-8",
};

export type RequestCheck =
  { ok: true; kind: ContentKind; path: string } | { ok: false; refusal: Refusal };

export function checkRequest(request: ContentRequest): RequestCheck {
  const path = contentPath(request.segments);
  const decision = decideContentRequest({
    method: request.method,
    secFetchDest: request.secFetchDest,
    path,
  });
  if (decision.serve && path !== null) return { ok: true, kind: decision.kind, path };
  if (decision.serve) return { ok: false, refusal: refuse(404, "path") };
  switch (decision.reason) {
    case "method":
      return { ok: false, refusal: refuse(405, "method") };
    case "bad_path":
      return { ok: false, refusal: refuse(404, "path") };
    case "not_framed":
      return { ok: false, refusal: refuse(403, "framing", CONTENT_MESSAGES.destination) };
    case "wrong_destination":
      return { ok: false, refusal: refuse(403, "destination") };
  }
}

export function findServedFile(
  files: readonly ProjectFile[],
  path: string,
  kind: ContentKind,
  secFetchDest: string | null,
): ProjectFile | null {
  const served = servedFiles(files);
  const trimmed = path.endsWith("/") ? path.slice(0, -1) : path;
  const candidates =
    kind === "document" && !/\.[a-z0-9]+$/.test(trimmed)
      ? [trimmed, `${trimmed}/index.html`]
      : [trimmed];
  const file = candidates
    .map((candidate) => served.find((entry) => entry.path === candidate))
    .find((entry) => entry !== undefined);
  if (file === undefined) return null;
  if (kind === "document") return file.mediaType === HTML ? file : null;
  const expected = secFetchDest === null ? undefined : ASSET_MEDIA[secFetchDest];
  return expected !== undefined && file.mediaType === expected ? file : null;
}

function compiled(
  compiler: ProjectCompiler,
  spec: Parameters<ProjectCompiler["compile"]>[0],
  datasets: DatasetTables,
): CompileResult {
  return compiler.compile(spec, "preview", { datasets });
}

export async function decidePreviewContent(
  token: string,
  request: ContentRequest,
  parts: PreviewContentParts,
): Promise<ContentOutcome> {
  const checked = checkRequest(request);
  if (!checked.ok) return checked.refusal;
  const claims = parts.tokens.verify(token, parts.now());
  if (claims === null) return refuse(403, "token");
  try {
    const store = await parts.store({ userId: claims.userId, workspaceId: claims.workspaceId });
    const version = await store.getVersion(claims.projectId, claims.versionId);
    if (version?.projectId !== claims.projectId || version.id !== claims.versionId)
      return refuse(404, "version");
    const spec =
      claims.runId === undefined
        ? version.spec
        : parts.draft === undefined
          ? null
          : await parts.draft(claims, store);
    if (spec === null) return refuse(404, "version");
    const loaded = await loadDatasetTables(spec, (sha256) =>
      store.getBlob(claims.projectId, sha256),
    );
    if (loaded.missing.length > 0) return refuse(500, "dataset");
    const result = compiled(parts.compiler(), spec, loaded.tables);
    if (!result.ok)
      return result.issues.some((issue) => issue.code === "dataset_missing")
        ? refuse(500, "dataset")
        : refuse(500, "compile");
    const file = findServedFile(result.files, checked.path, checked.kind, request.secFetchDest);
    if (file === null) return refuse(404, "file");
    return { type: "file", status: 200, guard: "served", kind: checked.kind, file };
  } catch {
    return refuse(503, "unavailable");
  }
}

const HOSTED_MISSING = refuse(404, "publication", CONTENT_MESSAGES.hostedMissing);

function withheld(): Refusal {
  return { ...HOSTED_MISSING, guard: "withheld" };
}

export async function decideHostedContent(
  slug: string,
  request: ContentRequest,
  parts: HostedContentParts,
): Promise<ContentOutcome> {
  if (!PUBLICATION_SLUG_PATTERN.test(slug)) return { ...HOSTED_MISSING };
  const checked = checkRequest(request);
  if (!checked.ok)
    return checked.refusal.guard === "framing"
      ? { type: "redirect", status: 303, guard: "framing", location: sharePath(slug) }
      : checked.refusal;
  let resolved: Awaited<ReturnType<PublicStudioReader["resolvePublication"]>>;
  let quotas: QuotaStore;
  try {
    resolved = await (await parts.reader()).resolvePublication(slug);
    quotas = await parts.quotas();
  } catch {
    return refuse(503, "unavailable");
  }
  if (resolved?.publication.status !== "live") return { ...HOSTED_MISSING };
  if (Date.parse(resolved.publication.expiresAt) <= parts.now().getTime())
    return { ...HOSTED_MISSING };
  const scope = "view.publication.day" as const;
  let decision: Awaited<ReturnType<QuotaStore["take"]>>;
  try {
    decision = await quotas.take({
      scope,
      subject: resolved.publication.id,
      limit: quotaLimit(scope, resolved.guest),
      windowSeconds: STUDIO_QUOTAS[scope].windowSeconds,
    });
  } catch {
    return refuse(503, "unavailable");
  }
  if (!decision.allowed)
    return {
      ...refuse(429, "quota"),
      retryAfterSeconds: retryAfterSeconds(decision, parts.now().getTime()),
    };
  try {
    const compiler = parts.compiler();
    const result = compiled(compiler, resolved.spec, resolved.datasets);
    if (!result.ok) return withheld();
    const { spec, datasets } = resolved;
    const render = decideHostedRender({
      approved: {
        outputHash: resolved.publication.outputHash,
        kitVersion: resolved.publication.kitVersion,
      },
      rendered: { outputHash: result.manifest.outputHash, kitVersion: compiler.kitVersion },
      recheck: () => {
        const report = parts.checker(compiler).check({
          spec,
          files: result.files,
          manifest: result.manifest,
          datasets,
          round: 0,
        });
        const verdict = parts.gate().evaluate({
          spec,
          files: result.files,
          manifest: result.manifest,
          report,
        });
        return { gate: report.gate, allowed: verdict.allowed };
      },
    });
    if (render === "withhold") return withheld();
    const file = findServedFile(result.files, checked.path, checked.kind, request.secFetchDest);
    if (file === null) return { ...HOSTED_MISSING, guard: "file" };
    return {
      type: "file",
      status: 200,
      guard: render === "serve" ? "served" : "served_rechecked",
      kind: checked.kind,
      file,
    };
  } catch {
    return withheld();
  }
}

const ORIGIN = /^https?:\/\/[a-z0-9.-]+(?::\d{2,5})?$/;
const BASE_SEGMENT = /^[A-Za-z0-9._-]{1,700}$/;
const FALLBACK_ORIGIN = "http://localhost";

export function contentOrigin(candidates: readonly (string | null | undefined)[]): string {
  for (const candidate of candidates) {
    const origin = candidate?.trim().toLowerCase();
    if (origin !== undefined && ORIGIN.test(origin)) return origin;
  }
  return FALLBACK_ORIGIN;
}

export function contentBasePath(mode: "preview" | "hosted", key: string): string {
  const segment = BASE_SEGMENT.test(key) ? key : "_";
  return mode === "preview" ? previewBasePath(segment) : hostedBasePath(segment);
}

function fileBody(file: ProjectFile): Uint8Array<ArrayBuffer> {
  if (file.encoding === "base64") return new Uint8Array(Buffer.from(file.content, "base64"));
  return new TextEncoder().encode(file.content);
}

export function contentResponse(
  outcome: ContentOutcome,
  context: { origin: string; basePath: string; hosted: boolean; method: string },
): Response {
  const file = outcome.type === "file" ? outcome.file : null;
  const headers = new Headers(
    studioContentHeaders({
      origin: context.origin,
      basePath: context.basePath,
      kind: outcome.type === "file" ? outcome.kind : "document",
      mediaType: file?.mediaType ?? CONTENT_TEXT,
      hosted: context.hosted,
    }),
  );
  if (outcome.type === "redirect") headers.set("Location", outcome.location);
  if (outcome.type === "refusal" && outcome.guard === "method") headers.set("Allow", "GET, HEAD");
  if (outcome.type === "refusal" && outcome.retryAfterSeconds !== undefined)
    headers.set("Retry-After", String(outcome.retryAfterSeconds));
  const body =
    file !== null
      ? fileBody(file)
      : new TextEncoder().encode(
          `${outcome.type === "refusal" ? outcome.message : "See the shared page."}\n`,
        );
  headers.set("Content-Length", String(body.byteLength));
  return new Response(context.method === "HEAD" ? null : body, {
    status: outcome.status,
    headers,
  });
}
