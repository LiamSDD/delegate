import { publicOriginConfig } from "@delegate/studio";
import { NextResponse, type NextRequest } from "next/server";

type Env = Record<string, string | undefined>;

export const PUBLIC_SITE_PREFIX = "/public-site";

export const PUBLIC_HOST_HEADERS: Readonly<Record<string, string>> = {
  "X-Robots-Tag": "noindex, nofollow, noarchive, nosnippet",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
};

const PUBLIC_PATHS: readonly RegExp[] = [
  /^\/$/,
  /^\/embed\.js$/,
  /^\/shell\.css$/,
  /^\/robots\.txt$/,
  /^\/p\/[^/]+$/,
  /^\/r\/[^/]+$/,
  /^\/e\/[^/]+(?:\/.*)?$/,
  /^\/api\/studio\/content\/[^/]+(?:\/.*)?$/,
];

export function deploymentOrigin(env: Env): string {
  const host = env.VERCEL_PROJECT_PRODUCTION_URL?.trim();
  return host === undefined || host === "" ? "http://localhost:3000" : `https://${host}`;
}

export function publicHost(env: Env): string | null {
  const config = publicOriginConfig({
    value: env.STUDIO_PUBLIC_ORIGIN,
    appOrigin: deploymentOrigin(env),
    production: env.NODE_ENV === "production",
  });
  return config.enabled ? new URL(config.origin).host : null;
}

export function requestHost(request: NextRequest): string {
  return (request.headers.get("host") ?? request.nextUrl.host).trim().toLowerCase();
}

export function isPublicSitePath(pathname: string): boolean {
  return pathname === PUBLIC_SITE_PREFIX || pathname.startsWith(`${PUBLIC_SITE_PREFIX}/`);
}

export function isPublicPath(pathname: string): boolean {
  return PUBLIC_PATHS.some((pattern) => pattern.test(pathname));
}

export function notFoundResponse(): NextResponse {
  return new NextResponse("Not found.\n", {
    status: 404,
    headers: {
      ...PUBLIC_HOST_HEADERS,
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}

export function publicHostResponse(request: NextRequest): NextResponse {
  const { pathname } = request.nextUrl;
  if (!isPublicPath(pathname)) return notFoundResponse();
  const target = request.nextUrl.clone();
  target.pathname = pathname === "/" ? PUBLIC_SITE_PREFIX : `${PUBLIC_SITE_PREFIX}${pathname}`;
  return NextResponse.rewrite(target, { headers: PUBLIC_HOST_HEADERS });
}
