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
  it("runs on every route but static files, so the public host can refuse the app", () => {
    const matches = (url: string) => unstable_doesMiddlewareMatch({ config, url });
    for (const url of ["/", "/studio/x", "/api/studio/projects", "/public-site/p/x", "/e/x/"])
      expect(matches(url), url).toBe(true);
    for (const url of ["/_next/static/chunks/app.js", "/_next/image", "/favicon.ico"])
      expect(matches(url), url).toBe(false);
    for (const url of ["/favicon.icox", "/_next/imagex", "/_next/staticfoo"])
      expect(matches(url), url).toBe(true);
  });

  it("leaves every /api/** route, the isolated content routes included, outside the page CSP", () => {
    for (const url of [
      "/api/studio/preview/v1.abc.def/index.html",
      "/api/studio/preview/v1.abc.def/assets/kit.js",
      "/api/studio/content/AbCdEfGhIjKlMnOpQrStUv/assets/kit.css",
      "/api/studio/projects",
      "/api/studio/ai/v1",
    ]) {
      const response = proxy(new NextRequest(`http://localhost${url}`));
      expect(response.headers.get("Content-Security-Policy"), url).toBeNull();
      expect(response.headers.get("set-cookie"), url).toBeNull();
      expect(response.headers.get("x-middleware-next"), url).toBe("1");
    }
  });

  it("skips prefetches as before", () => {
    const response = proxy(
      new NextRequest("http://localhost/runs", { headers: { "next-router-prefetch": "1" } }),
    );
    expect(response.headers.get("Content-Security-Policy")).toBeNull();
  });

  it("removes a trailing slash on Delegate's own host, as Next.js did", () => {
    const response = proxy(new NextRequest("http://localhost/runs/?tab=all"));
    expect(response.status).toBe(308);
    expect(response.headers.get("location")).toBe("http://localhost/runs?tab=all");
  });
});

describe("proxy on the public host", () => {
  const PUBLIC = "https://delegate-pages.vercel.app";
  const at = (url: string, init?: ConstructorParameters<typeof NextRequest>[1]) =>
    proxy(new NextRequest(url, init));

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  const onPublicHost = () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("VERCEL_PROJECT_PRODUCTION_URL", "trydelegate.app");
    vi.stubEnv("STUDIO_PUBLIC_ORIGIN", PUBLIC);
  };

  it("serves the public site's routes there, slash kept, under the internal prefix", () => {
    onPublicHost();
    const cases: [string, string][] = [
      ["/", "/public-site"],
      ["/embed.js", "/public-site/embed.js"],
      ["/shell.css", "/public-site/shell.css"],
      ["/robots.txt", "/public-site/robots.txt"],
      ["/p/AbCdEfGhIjKlMnOpQrStUv", "/public-site/p/AbCdEfGhIjKlMnOpQrStUv"],
      ["/r/AbCdEfGhIjKlMnOpQrStUv", "/public-site/r/AbCdEfGhIjKlMnOpQrStUv"],
      [
        "/e/6f1c3a52-3c5e-4d3c-9d55-0d2f3c1e9b10/",
        "/public-site/e/6f1c3a52-3c5e-4d3c-9d55-0d2f3c1e9b10/",
      ],
      [
        "/api/studio/content/AbCdEfGhIjKlMnOpQrStUv/assets/kit.css",
        "/public-site/api/studio/content/AbCdEfGhIjKlMnOpQrStUv/assets/kit.css",
      ],
    ];
    for (const [path, internal] of cases) {
      const response = at(`${PUBLIC}${path}?report=seen`);
      expect(response.headers.get("x-middleware-rewrite"), path).toBe(
        `${PUBLIC}${internal}?report=seen`,
      );
      expect(response.headers.get("X-Robots-Tag"), path).toBe(
        "noindex, nofollow, noarchive, nosnippet",
      );
      expect(response.headers.get("Content-Security-Policy"), path).toBeNull();
    }
  });

  it("answers 404 for every Delegate page and API there, and never sets a cookie", () => {
    onPublicHost();
    vi.stubEnv("DELEGATE_SESSION_SECRET", "p".repeat(32));
    for (const path of [
      "/runs",
      "/studio/x",
      "/settings/models",
      "/api/studio/projects",
      "/api/mcp",
      "/.well-known/agent-card.json",
      "/embed/6f1c3a52-3c5e-4d3c-9d55-0d2f3c1e9b10",
      "/public-site/p/x",
      "/p/a/b",
    ]) {
      const response = at(`${PUBLIC}${path}`, { headers: { cookie: "delegate_session=x" } });
      expect(response.status, path).toBe(404);
      expect(response.headers.get("set-cookie"), path).toBeNull();
      expect(response.headers.get("x-middleware-rewrite"), path).toBeNull();
    }
  });

  it("keeps the internal prefix unreachable on Delegate's own host", () => {
    onPublicHost();
    for (const path of [
      "/public-site",
      "/public-site/p/x",
      "/public-site/embed.js",
      "/Public-Site/p/x",
      "/%70ublic-site/e/x/",
    ])
      expect(at(`https://trydelegate.app${path}`).status, path).toBe(404);
  });

  it("treats a trailing dot or :443 on the public host as the public host", () => {
    onPublicHost();
    for (const host of ["delegate-pages.vercel.app.", "delegate-pages.vercel.app:443"]) {
      const response = proxy(new NextRequest("https://x/runs", { headers: { host } }));
      expect(response.status, host).toBe(404);
      expect(response.headers.get("set-cookie"), host).toBeNull();
    }
  });

  it("routes by the Host header the request arrived with", () => {
    onPublicHost();
    const viaHeader = proxy(
      new NextRequest("http://localhost:3000/p/AbCdEfGhIjKlMnOpQrStUv", {
        headers: { host: "delegate-pages.vercel.app" },
      }),
    );
    expect(viaHeader.headers.get("x-middleware-rewrite")).toBe(
      "http://localhost:3000/public-site/p/AbCdEfGhIjKlMnOpQrStUv",
    );
    const own = proxy(
      new NextRequest("http://localhost:3000/runs", { headers: { host: "trydelegate.app" } }),
    );
    expect(own.headers.get("Content-Security-Policy")).toContain("frame-ancestors 'none'");
  });

  it("routes nothing to the public site when the origin is unset or on Delegate's own site", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("VERCEL_PROJECT_PRODUCTION_URL", "trydelegate.app");
    expect(at(`${PUBLIC}/p/x`).headers.get("x-middleware-rewrite")).toBeNull();
    vi.stubEnv("STUDIO_PUBLIC_ORIGIN", "https://pages.trydelegate.app");
    expect(at("https://pages.trydelegate.app/p/x").headers.get("x-middleware-rewrite")).toBeNull();
    vi.stubEnv("STUDIO_PUBLIC_ORIGIN", "https://trydelegate.app");
    const own = at("https://trydelegate.app/runs");
    expect(own.status).toBe(200);
    expect(own.headers.get("Content-Security-Policy")).toContain("frame-ancestors 'none'");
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
