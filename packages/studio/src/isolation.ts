import { FILE_PATH_PATTERN } from "./version";

export const FRAME_SANDBOX = "allow-scripts" as const;
export const ASSETS_DIRECTORY = "assets/" as const;

export const CONTENT_KINDS = ["document", "asset"] as const;
export type ContentKind = (typeof CONTENT_KINDS)[number];

export interface ContentHeaderInput {
  origin: string;
  basePath: string;
  kind: ContentKind;
  mediaType: string;
  hosted: boolean;
  embed?: boolean;
  frameAncestors?: readonly string[];
}

const ORIGIN = /^https?:\/\/[a-z0-9.-]+(?::\d{2,5})?$/;
const BASE_PATH = /^\/api\/studio\/(?:preview|content|code\/preview)\/[A-Za-z0-9._-]+\/$/;
const EMBED_BASE_PATH = /^\/e\/[A-Za-z0-9-]+\/$/;
const FRAME_ANCESTOR = /^https:\/\/[a-z0-9](?:[a-z0-9.-]{0,252}[a-z0-9])?(?::\d{1,5})?$/;

export const EMBED_CACHE_CONTROL = "public, max-age=0, s-maxage=60" as const;

function frameAncestors(input: Pick<ContentHeaderInput, "basePath" | "frameAncestors">): string {
  if (!EMBED_BASE_PATH.test(input.basePath)) {
    if (input.frameAncestors !== undefined)
      throw new Error("Only embed content lists its own frame ancestors");
    return "'self'";
  }
  const listed = input.frameAncestors ?? [];
  if (listed.length === 0 || listed.length > 10)
    throw new Error("Embed content needs between 1 and 10 frame ancestors");
  for (const entry of listed)
    if (!FRAME_ANCESTOR.test(entry))
      throw new Error("A frame ancestor must be a plain https origin");
  return listed.join(" ");
}

export function contentSecurityPolicy(
  input: Pick<ContentHeaderInput, "origin" | "basePath" | "frameAncestors">,
): string {
  if (!ORIGIN.test(input.origin)) throw new Error("Studio content needs a plain origin");
  if (!BASE_PATH.test(input.basePath) && !EMBED_BASE_PATH.test(input.basePath))
    throw new Error("Studio content needs a content base path");
  const ancestors = frameAncestors(input);
  const assets = `${input.origin}${input.basePath}${ASSETS_DIRECTORY}`;
  return [
    `sandbox ${FRAME_SANDBOX}`,
    "default-src 'none'",
    `script-src ${assets}`,
    `style-src ${assets}`,
    "img-src data:",
    "connect-src 'none'",
    "form-action 'none'",
    "base-uri 'none'",
    "object-src 'none'",
    "frame-src 'none'",
    "worker-src 'none'",
    `frame-ancestors ${ancestors}`,
  ].join("; ");
}

export const CONTENT_PERMISSIONS_POLICY =
  "accelerometer=(), camera=(), clipboard-read=(), display-capture=(), geolocation=(), gyroscope=(), microphone=(), payment=(), publickey-credentials-get=(), usb=()";

export function studioContentHeaders(input: ContentHeaderInput): Record<string, string> {
  return {
    "Content-Type": input.mediaType,
    "Content-Security-Policy": contentSecurityPolicy(input),
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "Permissions-Policy": CONTENT_PERMISSIONS_POLICY,
    "X-Robots-Tag": "noindex, nofollow, noarchive",
    "Cache-Control":
      input.embed === true || input.hosted ? EMBED_CACHE_CONTROL : "private, no-store",
    "Cross-Origin-Resource-Policy": "cross-origin",
    Vary: "Sec-Fetch-Dest",
  };
}

export const REQUIRED_CONTENT_HEADERS = [
  "Content-Security-Policy",
  "X-Content-Type-Options",
  "Referrer-Policy",
  "Permissions-Policy",
  "X-Robots-Tag",
  "Cache-Control",
] as const;

export const FORBIDDEN_CONTENT_HEADERS = [
  "Set-Cookie",
  "Access-Control-Allow-Origin",
  "Access-Control-Allow-Credentials",
] as const;

export type ContentRequestDecision =
  | { serve: true; kind: ContentKind }
  | { serve: false; reason: "not_framed" | "wrong_destination" | "bad_path" | "method" };

const ASSET_DESTINATIONS: ReadonlySet<string> = new Set(["script", "style"]);

export function contentPath(segments: readonly string[] | undefined): string | null {
  const path = (segments ?? []).join("/");
  if (path === "") return "index.html";
  return FILE_PATH_PATTERN.test(path) ? path : null;
}

export function decideContentRequest(request: {
  method: string;
  secFetchDest: string | null;
  path: string | null;
}): ContentRequestDecision {
  if (request.method !== "GET" && request.method !== "HEAD")
    return { serve: false, reason: "method" };
  if (request.path === null) return { serve: false, reason: "bad_path" };
  const asset = request.path.startsWith(ASSETS_DIRECTORY);
  if (asset)
    return request.secFetchDest !== null && ASSET_DESTINATIONS.has(request.secFetchDest)
      ? { serve: true, kind: "asset" }
      : { serve: false, reason: "wrong_destination" };
  if (request.secFetchDest === "iframe") return { serve: true, kind: "document" };
  return {
    serve: false,
    reason: request.secFetchDest === "document" ? "not_framed" : "wrong_destination",
  };
}

export function isOpaqueOrigin(origin: string | null): boolean {
  return origin === "null";
}
