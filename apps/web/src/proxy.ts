import { type NextRequest, NextResponse } from "next/server";

import { isEmbedPath } from "@/lib/agents/embed";
import {
  isPublicSitePath,
  notFoundResponse,
  publicHost,
  publicHostResponse,
  requestHost,
} from "@/lib/public-host";
import {
  buildContentSecurityPolicy,
  EMBED_REQUEST_HEADER,
  isHandOffPath,
  createNonce,
  CSP_HEADER,
  NONCE_REQUEST_HEADER,
} from "@/lib/security-headers";
import {
  refreshedSessionCookie,
  SESSION_COOKIE,
  sessionCookieOptions,
} from "@/server/session-cookie";

function isPrefetch(request: NextRequest): boolean {
  return (
    request.headers.has("next-router-prefetch") || request.headers.get("purpose") === "prefetch"
  );
}

export function proxy(request: NextRequest): NextResponse {
  const { pathname } = request.nextUrl;
  const host = publicHost(process.env);
  if (host !== null && requestHost(request) === host) return publicHostResponse(request);
  if (isPublicSitePath(pathname)) return notFoundResponse();
  if (pathname.length > 1 && pathname.endsWith("/")) {
    const target = new URL(request.url);
    target.pathname = pathname.slice(0, -1);
    return NextResponse.redirect(target, 308);
  }
  if (pathname.startsWith("/api") || isPrefetch(request)) return NextResponse.next();
  return pageResponse(request);
}

function pageResponse(request: NextRequest): NextResponse {
  const nonce = createNonce();
  const embed = isEmbedPath(request.nextUrl.pathname);
  const policy = buildContentSecurityPolicy({
    nonce,
    isDev: process.env.NODE_ENV === "development",
    frameable: embed,
    handOff: isHandOffPath(request.nextUrl.pathname),
  });

  const requestHeaders = new Headers(request.headers);
  requestHeaders.delete(EMBED_REQUEST_HEADER);
  if (embed) requestHeaders.set(EMBED_REQUEST_HEADER, "1");
  requestHeaders.set(NONCE_REQUEST_HEADER, nonce);
  requestHeaders.set(CSP_HEADER, policy);

  const response = NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set(CSP_HEADER, policy);
  const refreshed = refreshedSessionCookie(
    request.cookies.get(SESSION_COOKIE)?.value,
    process.env.DELEGATE_SESSION_SECRET ?? null,
  );
  if (refreshed !== null)
    response.cookies.set(
      SESSION_COOKIE,
      refreshed,
      sessionCookieOptions(process.env.NODE_ENV === "production"),
    );
  return response;
}

export const config = {
  matcher: ["/((?!_next/static/|_next/image$|favicon\\.ico$).*)"],
};
