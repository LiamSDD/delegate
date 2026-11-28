import { unstable_doesMiddlewareMatch } from "next/experimental/testing/server";
import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";

import { config, proxy } from "./proxy";
import { SESSION_COOKIE, SESSION_MAX_AGE_SECONDS, signSession } from "./server/session-cookie";

function nonceOf(policy: string | null): string | undefined {
  return policy?.match(/'nonce-([A-Za-z0-9+/=]+)'/)?.[1];
}

describe("proxy", () => {
  it("sends a fresh nonce CSP on the response and forwards it to rendering", () => {
    const response = proxy(new NextRequest("http://localhost/"));
    const policy = response.headers.get("Content-Security-Policy");
    const nonce = nonceOf(policy);
    expect(nonce).toBeDefined();
    expect(response.headers.get("x-middleware-request-x-nonce")).toBe(nonce);
    expect(response.headers.get("x-middleware-request-content-security-policy")).toBe(policy);
  });

  it("never reuses a nonce across requests", () => {
    const first = proxy(new NextRequest("http://localhost/"));
    const second = proxy(new NextRequest("http://localhost/"));
    expect(nonceOf(first.headers.get("Content-Security-Policy"))).not.toBe(
      nonceOf(second.headers.get("Content-Security-Policy")),
    );
  });
});

describe("proxy framing", () => {
  const policy = (path: string, headers: Record<string, string> = {}) =>
    proxy(new NextRequest(`http://localhost${path}`, { headers }));

  it("allows any ancestor to frame only the embed route", () => {
    const embed = policy("/embed/6f1c3a52-3c5e-4d3c-9d55-0d2f3c1e9b10");
    expect(embed.headers.get("Content-Security-Policy")).toContain("frame-ancestors *");
    expect(embed.headers.get("x-middleware-request-x-delegate-embed")).toBe("1");
    for (const path of ["/", "/agents/6f1c3a52-3c5e-4d3c-9d55-0d2f3c1e9b10", "/embedded/x"]) {
      expect(policy(path).headers.get("Content-Security-Policy")).toContain(
        "frame-ancestors 'none'",
      );
    }
  });

  it("does not let a client claim the embed chrome on other routes", () => {
    const spoofed = policy("/runs", { "x-delegate-embed": "1" });
    expect(spoofed.headers.get("x-middleware-request-x-delegate-embed")).toBeNull();
  });
});

describe("proxy matcher", () => {
  it("leaves every /api/studio/** route, the isolated content routes included, outside the page CSP", () => {
    const matches = (url: string) => unstable_doesMiddlewareMatch({ config, url });
    expect(matches("/studio/6f1c3a52-3c5e-4d3c-9d55-0d2f3c1e9b10")).toBe(true);
    for (const url of [
      "/api/studio/preview/v1.abc.def/index.html",
      "/api/studio/preview/v1.abc.def/assets/kit.js",
      "/api/studio/content/AbCdEfGhIjKlMnOpQrStUv/",
      "/api/studio/content/AbCdEfGhIjKlMnOpQrStUv/assets/kit.css",
      "/api/studio/projects",
      "/api/studio/ai/v1",
    ])
      expect(matches(url), url).toBe(false);
  });
});

describe("proxy session refresh", () => {
  const secret = "p".repeat(32);
  const session = {
    userId: "5d1f6a0e-8b8f-4f53-9a43-3f0f1d2b7c11",
    workspaceId: "0b6c9a55-2f0e-4f0d-8c1a-7e9d3b2a1f00",
  };
  const page = (cookie: string) =>
    proxy(
      new NextRequest("http://localhost/runs", {
        headers: { cookie: `${SESSION_COOKIE}=${cookie}` },
      }),
    );

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("re-sends a valid session cookie older than a day with the full lifetime on a page view", () => {
    vi.stubEnv("DELEGATE_SESSION_SECRET", secret);
    const old = signSession(session, secret, new Date(Date.now() - 3 * 86_400_000));
    const header = page(old).headers.get("set-cookie") ?? "";
    expect(header).toContain(`${SESSION_COOKIE}=`);
    expect(header).toContain(`Max-Age=${String(SESSION_MAX_AGE_SECONDS)}`);
    expect(header).toMatch(/HttpOnly/i);
    expect(header).not.toContain(old);
  });

  it("leaves a fresh, forged or unsigned-for-this-server cookie alone", () => {
    vi.stubEnv("DELEGATE_SESSION_SECRET", secret);
    expect(page(signSession(session, secret)).headers.get("set-cookie")).toBeNull();
    const forged = signSession(session, "f".repeat(32), new Date(Date.now() - 3 * 86_400_000));
    expect(page(forged).headers.get("set-cookie")).toBeNull();
    vi.stubEnv("DELEGATE_SESSION_SECRET", "");
    const old = signSession(session, secret, new Date(Date.now() - 3 * 86_400_000));
    expect(page(old).headers.get("set-cookie")).toBeNull();
  });
});
