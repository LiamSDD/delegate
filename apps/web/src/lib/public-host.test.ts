import { describe, expect, it } from "vitest";

import { EVERY_RESPONSE } from "../../../public-sites/next.config";
import nextConfig, {
  PUBLIC_HOST_SECURITY_HEADERS,
  securityHeaderRules,
  STATIC_SECURITY_HEADERS,
} from "../../next.config";
import { isPublicSitePath, offPublicHost, PUBLIC_HOST_HEADERS, publicHost } from "./public-host";

describe("the public host's headers", () => {
  it("match the standalone public site's, so moving it into Delegate changes nothing", () => {
    expect(PUBLIC_HOST_SECURITY_HEADERS).toEqual(EVERY_RESPONSE);
    for (const [key, value] of Object.entries(PUBLIC_HOST_HEADERS))
      expect(EVERY_RESPONSE).toContainEqual({ key, value });
  });

  it("apply only on the public host, and Delegate's own headers everywhere else", () => {
    expect(securityHeaderRules(undefined)).toEqual([
      { source: "/:path*", headers: [...STATIC_SECURITY_HEADERS] },
    ]);
    const host = [{ type: "host", value: "delegate-pages\\.vercel\\.app" }];
    expect(securityHeaderRules("https://delegate-pages.vercel.app")).toEqual([
      { source: "/:path*", missing: host, headers: [...STATIC_SECURITY_HEADERS] },
      { source: "/:path*", has: host, headers: [...PUBLIC_HOST_SECURITY_HEADERS] },
    ]);
  });

  it("keep the trailing slash for the content base path, as the public site did", () => {
    expect(nextConfig.skipTrailingSlashRedirect).toBe(true);
  });
});

describe("the header rules for a misconfigured public origin", () => {
  const production = { NODE_ENV: "production", VERCEL_PROJECT_PRODUCTION_URL: "trydelegate.app" };

  it("keep Delegate's own headers everywhere when the origin is Delegate's site, http or has a port", () => {
    for (const value of [
      "https://trydelegate.app",
      "https://pages.trydelegate.app",
      "http://delegate-pages.vercel.app",
      "https://delegate-pages.vercel.app:8443",
      "https://delegate-pages.vercel.app/path",
    ])
      expect(securityHeaderRules(value, production), value).toEqual([
        { source: "/:path*", headers: [...STATIC_SECURITY_HEADERS] },
      ]);
    expect(securityHeaderRules("https://delegate-pages.vercel.app/", production)).toHaveLength(2);
  });
});

describe("offPublicHost", () => {
  const env = {
    NODE_ENV: "production",
    VERCEL_PROJECT_PRODUCTION_URL: "trydelegate.app",
    STUDIO_PUBLIC_ORIGIN: "https://delegate-pages.vercel.app",
  };
  const at = (host: string) =>
    new Request("https://x/public-site/p/AbCdEfGhIjKlMnOpQrStUv", { headers: { host } });

  it("lets a public route answer only on the public host, trailing dot and :443 included", () => {
    for (const host of [
      "delegate-pages.vercel.app",
      "Delegate-Pages.vercel.app.",
      "delegate-pages.vercel.app:443",
    ])
      expect(offPublicHost(at(host), env), host).toBeNull();
    for (const host of ["trydelegate.app", "delegate-abc-freshsumm.vercel.app", "evil.example"])
      expect(offPublicHost(at(host), env)?.status, host).toBe(404);
    expect(
      offPublicHost(at("delegate-pages.vercel.app"), { ...env, STUDIO_PUBLIC_ORIGIN: "" })?.status,
    ).toBe(404);
  });
});

describe("isPublicSitePath", () => {
  it("catches the internal prefix in any case and percent-encoding", () => {
    for (const path of [
      "/public-site",
      "/Public-Site/p/x",
      "/PUBLIC-SITE/e/x/",
      "/%70ublic-site/p/x",
      "/public%2Dsite/r/x",
    ])
      expect(isPublicSitePath(path), path).toBe(true);
    for (const path of ["/public-sites", "/publicsite", "/p/public-site", "/runs"])
      expect(isPublicSitePath(path), path).toBe(false);
  });
});

describe("publicHost", () => {
  const production = { NODE_ENV: "production", VERCEL_PROJECT_PRODUCTION_URL: "trydelegate.app" };

  it("is the host of a valid public origin on another site", () => {
    expect(
      publicHost({ ...production, STUDIO_PUBLIC_ORIGIN: "https://delegate-pages.vercel.app/" }),
    ).toBe("delegate-pages.vercel.app");
    expect(publicHost({ STUDIO_PUBLIC_ORIGIN: "http://127.0.0.1:3000" })).toBe("127.0.0.1:3000");
  });

  it("is null when unset, invalid, plain http in production or on Delegate's own site", () => {
    for (const value of [
      undefined,
      "",
      "delegate-pages.vercel.app",
      "http://delegate-pages.vercel.app",
      "https://trydelegate.app",
      "https://pages.trydelegate.app",
    ])
      expect(publicHost({ ...production, STUDIO_PUBLIC_ORIGIN: value }), String(value)).toBeNull();
  });
});
