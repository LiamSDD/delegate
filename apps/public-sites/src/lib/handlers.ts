import {
  contentPath,
  decideContentRequest,
  decideHostedRender,
  hostedBasePath,
  PUBLIC_ORIGIN_HEADERS,
  PublicationSlugSchema,
  PublicReportRequestSchema,
  quotaAddress,
  studioContentHeaders,
  StudioNotImplementedError,
  type ProjectCompiler,
  type PublishGate,
  type SpecChecker,
} from "@delegate/studio";

import { ReaderMisconfiguredError, type PublicReader } from "./reader";
import {
  CDN_CACHE,
  goneHtml,
  htmlResponse,
  shellHtml,
  textResponse,
  type ReportNotice,
} from "./site";

export interface Kit {
  compiler: ProjectCompiler;
  checker: SpecChecker;
  gate: PublishGate;
}

export interface SiteDeps {
  reader: () => PublicReader;
  kit: () => Kit;
  now?: () => Date;
}

const UNAVAILABLE =
  "This public page service is not configured yet. Nothing is served here until it is.";

export function originOf(request: Request): string {
  const host = request.headers.get("x-forwarded-host")?.split(",")[0]?.trim();
  const proto = request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim();
  if (host !== undefined && host !== "") return `${proto === "http" ? "http" : "https"}://${host}`;
  return new URL(request.url).origin;
}

export function clientAddress(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return quotaAddress(forwarded ?? request.headers.get("x-real-ip"));
}

export async function guarded(work: () => Promise<Response>): Promise<Response> {
  try {
    return await work();
  } catch (error: unknown) {
    if (error instanceof StudioNotImplementedError || error instanceof ReaderMisconfiguredError)
      return textResponse(`${UNAVAILABLE}\n`, 503);
    console.error("public site request failed", error instanceof Error ? error.name : "error");
    return textResponse("Something went wrong on this public page service.\n", 500);
  }
}

const NOTICES = new Set<ReportNotice>(["recorded", "seen", "limited", "invalid"]);

export function handleShell(request: Request, slug: string, deps: SiteDeps): Promise<Response> {
  return guarded(async () => {
    if (!PublicationSlugSchema.safeParse(slug).success)
      return htmlResponse(goneHtml(), { status: 404, cache: CDN_CACHE });
    const page = await deps.reader().resolve(slug);
    if (page === null) return htmlResponse(goneHtml(), { status: 404, cache: CDN_CACHE });
    const access = await deps.reader().access(slug, true);
    if (!access.visible) return htmlResponse(goneHtml(), { status: 404, cache: "no-store" });
    const requested = new URL(request.url).searchParams.get("report") as ReportNotice | null;
    const notice = requested !== null && NOTICES.has(requested) ? requested : null;
    return htmlResponse(
      shellHtml({ slug, expiresAt: page.expiresAt, now: deps.now?.() ?? new Date(), notice }),
      { cache: notice === null && !access.counted ? CDN_CACHE : "no-store" },
    );
  });
}

export function handleContent(
  request: Request,
  slug: string,
  segments: readonly string[] | undefined,
  deps: SiteDeps,
): Promise<Response> {
  return guarded(async () => {
    const path = contentPath(segments);
    const decision = decideContentRequest({
      method: request.method,
      secFetchDest: request.headers.get("sec-fetch-dest"),
      path,
    });
    if (!decision.serve) {
      if (decision.reason === "not_framed" && PublicationSlugSchema.safeParse(slug).success)
        return textResponse(
          `This content is only shown inside its public page, under the user-generated banner: ${originOf(request)}/p/${slug}\n`,
          403,
        );
      return textResponse("Not found.\n", decision.reason === "method" ? 405 : 404);
    }
    if (!PublicationSlugSchema.safeParse(slug).success || path === null)
      return textResponse("Not found.\n", 404);
    const page = await deps.reader().resolve(slug);
    if (page === null) return textResponse("This page is not available.\n", 404, CDN_CACHE);
    const access = await deps.reader().access(slug, false);
    if (!access.visible) return textResponse("This page is not available.\n", 404, "no-store");
    const kit = deps.kit();
    const compiled = kit.compiler.compile(page.spec, "preview", { datasets: page.datasets });
    if (!compiled.ok) return textResponse("This page is not available.\n", 404, CDN_CACHE);
    const render = decideHostedRender({
      approved: { outputHash: page.outputHash, kitVersion: page.kitVersion },
      rendered: {
        outputHash: compiled.manifest.outputHash,
        kitVersion: compiled.manifest.kitVersion,
      },
      recheck: () => {
        const report = kit.checker.check({
          spec: page.spec,
          files: compiled.files,
          manifest: compiled.manifest,
          datasets: page.datasets,
          round: 0,
        });
        const verdict = kit.gate.evaluate({
          spec: page.spec,
          files: compiled.files,
          manifest: compiled.manifest,
          report,
        });
        return { gate: report.gate, allowed: verdict.allowed };
      },
    });
    if (render === "withhold") return textResponse("This page is not available.\n", 404, CDN_CACHE);
    const file = compiled.files.find((entry) => entry.path === path);
    const document = file?.mediaType.startsWith("text/html") === true;
    if (file === undefined || (decision.kind === "document") !== document)
      return textResponse("Not found.\n", 404, CDN_CACHE);
    const headers = new Headers(
      studioContentHeaders({
        origin: originOf(request),
        basePath: hostedBasePath(slug),
        kind: decision.kind,
        mediaType: file.mediaType,
        hosted: true,
      }),
    );
    for (const [name, value] of Object.entries(PUBLIC_ORIGIN_HEADERS)) headers.set(name, value);
    const body = file.encoding === "utf8" ? file.content : Buffer.from(file.content, "base64");
    return new Response(request.method === "HEAD" ? null : body, { status: 200, headers });
  });
}

function sameOrigin(request: Request): boolean {
  const site = request.headers.get("sec-fetch-site");
  if (site !== null) return site === "same-origin";
  const origin = request.headers.get("origin");
  return origin !== null && origin === originOf(request);
}

function back(slug: string, notice: ReportNotice): Response {
  return new Response(null, {
    status: 303,
    headers: {
      ...PUBLIC_ORIGIN_HEADERS,
      Location: `/p/${slug}?report=${notice}`,
      "Cache-Control": "no-store",
    },
  });
}

export function handleReport(request: Request, slug: string, deps: SiteDeps): Promise<Response> {
  return guarded(async () => {
    if (request.method !== "POST") return textResponse("Use the report button on the page.\n", 405);
    if (!PublicationSlugSchema.safeParse(slug).success) return textResponse("Not found.\n", 404);
    if (!sameOrigin(request))
      return textResponse("Reports are accepted only from the page's own report button.\n", 403);
    const type = request.headers.get("content-type") ?? "";
    if (!type.startsWith("application/x-www-form-urlencoded")) return back(slug, "invalid");
    const text = await request.text();
    if (text.length > 4_096) return back(slug, "invalid");
    const form = new URLSearchParams(text);
    const note = form.get("note")?.trim();
    const parsed = PublicReportRequestSchema.safeParse({
      reason: form.get("reason"),
      ...(note === undefined || note === "" ? {} : { note }),
    });
    const reporter = clientAddress(request);
    if (!parsed.success || reporter === "unknown") return back(slug, "invalid");
    const outcome = await deps.reader().report({
      slug,
      reporter,
      reason: parsed.data.reason,
      ...(parsed.data.note === undefined ? {} : { note: parsed.data.note }),
    });
    return back(slug, outcome.limited ? "limited" : outcome.recorded ? "recorded" : "seen");
  });
}
