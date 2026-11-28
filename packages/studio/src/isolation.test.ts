import { describe, expect, it } from "vitest";

import { embedBasePath } from "./embed";
import { contentSecurityPolicy, studioContentHeaders } from "./isolation";

const ORIGIN = "https://delegate-sites.example";
const EMBED = "33333333-3333-4333-8333-333333333333";

describe("embed content headers", () => {
  it("frames embed content only on the listed origins", () => {
    const csp = contentSecurityPolicy({
      origin: ORIGIN,
      basePath: "/e/abc/",
      frameAncestors: ["https://a.com", "https://b.com"],
    });
    expect(csp).toContain("frame-ancestors https://a.com https://b.com");
    expect(csp).not.toContain("'self'");
    expect(csp).toContain(`script-src ${ORIGIN}/e/abc/assets/`);
    expect(csp).toContain("sandbox allow-scripts");
    expect(csp).toContain("connect-src 'none'");
  });

  it.each([
    ["https://a.com; script-src *"],
    ["https://a.com https://b.com"],
    ["*"],
    ["'self'"],
    ["http://a.com"],
    ["https://a.com/path"],
    [""],
  ])("refuses the frame ancestor %j", (entry) => {
    expect(() =>
      contentSecurityPolicy({ origin: ORIGIN, basePath: "/e/abc/", frameAncestors: [entry] }),
    ).toThrow();
  });

  it("needs a frame ancestor list for an embed path and a known embed path shape", () => {
    expect(() => contentSecurityPolicy({ origin: ORIGIN, basePath: "/e/abc/" })).toThrow();
    expect(() =>
      contentSecurityPolicy({ origin: ORIGIN, basePath: "/e/abc/", frameAncestors: [] }),
    ).toThrow();
    expect(() =>
      contentSecurityPolicy({
        origin: ORIGIN,
        basePath: "/e/a_b/",
        frameAncestors: ["https://a.com"],
      }),
    ).toThrow();
    expect(() =>
      contentSecurityPolicy({
        origin: ORIGIN,
        basePath: "/e/abc",
        frameAncestors: ["https://a.com"],
      }),
    ).toThrow();
  });

  it("caches embed responses at the CDN for at most 60 seconds", () => {
    const headers = studioContentHeaders({
      origin: ORIGIN,
      basePath: embedBasePath(EMBED),
      kind: "document",
      mediaType: "text/html; charset=utf-8",
      hosted: true,
      embed: true,
      frameAncestors: ["https://shop.example.com"],
    });
    expect(headers["Cache-Control"]).toBe("public, max-age=0, s-maxage=60");
    expect(headers["Content-Security-Policy"]).toContain(
      "frame-ancestors https://shop.example.com",
    );
  });

  it("keeps the preview and public-link policies unchanged", () => {
    const preview = contentSecurityPolicy({
      origin: ORIGIN,
      basePath: "/api/studio/preview/abc/",
    });
    expect(preview).toContain("frame-ancestors 'self'");
  });
});
