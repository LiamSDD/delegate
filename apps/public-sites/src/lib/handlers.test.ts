import {
  PUBLIC_ORIGIN_HEADERS,
  PUBLIC_ROBOTS_TXT,
  STUDIO_PUBLIC_COPY,
  StudioNotImplementedError,
  type ProjectSpec,
} from "@delegate/studio";
import {
  createFakeChecker,
  createFakeCompiler,
  createFakePublishGate,
  sampleSpec,
} from "@delegate/studio/testing";
import { describe, expect, it } from "vitest";

import { EVERY_RESPONSE } from "../../next.config";
import { handleContent, handleReport, handleShell, type SiteDeps } from "./handlers";
import { type LinkAccess, type PublicPage, type PublicReader } from "./reader";
import { robotsResponse, SHELL_CSP, SHELL_TITLE } from "./site";

const ORIGIN = "https://guest-pages.example";
const SLUG = "AbCdEfGhIjKlMnOpQrStUv";
const NOW = new Date("2026-11-26T10:00:00Z");
const compiler = createFakeCompiler();

function pageFor(spec: ProjectSpec = sampleSpec()): PublicPage {
  const compiled = compiler.compile(spec, "preview");
  if (!compiled.ok) throw new Error("fixture does not compile");
  return {
    slug: SLUG,
    outputHash: compiled.manifest.outputHash,
    kitVersion: compiled.manifest.kitVersion,
    createdAt: NOW.toISOString(),
    expiresAt: new Date(NOW.getTime() + 72 * 3_600_000).toISOString(),
    spec,
    datasets: new Map(),
  };
}

interface Recorder extends PublicReader {
  reports: { slug: string; reporter: string; reason: string }[];
  accesses: { slug: string; count: boolean }[];
}

function reader(
  page: PublicPage | null,
  outcome = { recorded: true, suspended: false, limited: false },
  access: LinkAccess = { visible: true, counted: false },
): Recorder {
  const reports: Recorder["reports"] = [];
  const accesses: Recorder["accesses"] = [];
  return {
    reports,
    accesses,
    resolve: (slug) => Promise.resolve(slug === SLUG ? page : null),
    access(slug, count) {
      accesses.push({ slug, count });
      return Promise.resolve(access);
    },
    report(input) {
      reports.push(input);
      return Promise.resolve(outcome);
    },
    resolveEmbed: () => Promise.resolve(null),
    readEmbedFile: () => Promise.resolve(null),
    countEmbedView: () => Promise.resolve(false),
  };
}

function deps(source: PublicReader, kit = createFakeCompiler()): SiteDeps {
  return {
    reader: () => source,
    kit: () => ({ compiler: kit, checker: createFakeChecker(), gate: createFakePublishGate() }),
    now: () => NOW,
  };
}

function get(path: string, headers: Record<string, string> = {}): Request {
  return new Request(`${ORIGIN}${path}`, { headers });
}

function expectPublicHeaders(response: Response) {
  for (const [name, value] of Object.entries(PUBLIC_ORIGIN_HEADERS))
    expect(response.headers.get(name), name).toBe(value);
  expect(response.headers.get("set-cookie")).toBeNull();
}

describe("the public origin", () => {
  it("serves the shell with the banner and report button outside a sandboxed frame", async () => {
    const response = await handleShell(get(`/p/${SLUG}`), SLUG, deps(reader(pageFor())));
    expect(response.status).toBe(200);
    expectPublicHeaders(response);
    expect(response.headers.get("content-security-policy")).toBe(SHELL_CSP);
    expect(response.headers.get("x-frame-options")).toBe("DENY");
    expect(response.headers.get("cache-control")).toContain("s-maxage=60");
    const html = await response.text();
    const banner = html.indexOf(STUDIO_PUBLIC_COPY.banner);
    const frame = html.indexOf("<iframe");
    expect(banner).toBeGreaterThan(-1);
    expect(frame).toBeGreaterThan(banner);
    expect(html.slice(0, frame)).toContain(STUDIO_PUBLIC_COPY.report);
    expect(html).toContain('sandbox="allow-scripts"');
    expect(html).not.toContain("allow-same-origin");
    expect(html).not.toContain("allow-top-navigation");
    expect(html).toContain(`src="/api/studio/content/${SLUG}/"`);
    expect(html).toContain(`<title>${SHELL_TITLE}</title>`);
    expect(html).toContain('name="robots" content="noindex');
    expect(html).not.toMatch(/<script/i);
    expect(html).toContain("Deleted in 72 h 0 min");
  });

  it("counts a view on the shell only, and stops CDN caching while views are counted", async () => {
    const counting = reader(pageFor(), undefined, { visible: true, counted: true });
    const shell = await handleShell(get(`/p/${SLUG}`), SLUG, deps(counting));
    expect(shell.status).toBe(200);
    expect(shell.headers.get("cache-control")).toBe("no-store");
    await handleContent(
      get(`/api/studio/content/${SLUG}/`, { "sec-fetch-dest": "iframe" }),
      SLUG,
      undefined,
      deps(counting),
    );
    expect(counting.accesses).toEqual([
      { slug: SLUG, count: true },
      { slug: SLUG, count: false },
    ]);
  });

  it("answers 404 for a link its owner paused, on the shell and the framed content", async () => {
    const paused = reader(pageFor(), undefined, { visible: false, counted: false });
    const shell = await handleShell(get(`/p/${SLUG}`), SLUG, deps(paused));
    expect(shell.status).toBe(404);
    expect(shell.headers.get("cache-control")).toBe("no-store");
    expectPublicHeaders(shell);
    expect(await shell.text()).toContain("This page is not available");
    const content = await handleContent(
      get(`/api/studio/content/${SLUG}/`, { "sec-fetch-dest": "iframe" }),
      SLUG,
      undefined,
      deps(paused),
    );
    expect(content.status).toBe(404);
    expect(content.headers.get("cache-control")).toBe("no-store");
  });

  it("answers 404 with noindex for an unknown, expired or taken-down slug and a guessed one", async () => {
    for (const slug of [SLUG, "short", "../../etc/passwd"]) {
      const response = await handleShell(get(`/p/${slug}`), slug, deps(reader(null)));
      expect(response.status).toBe(404);
      expectPublicHeaders(response);
      expect(await response.text()).toContain("This page is not available");
    }
  });

  it("serves the kit's recompiled files only into the frame, under the isolation headers and noindex", async () => {
    const source = reader(pageFor());
    const document = await handleContent(
      get(`/api/studio/content/${SLUG}/`, { "sec-fetch-dest": "iframe" }),
      SLUG,
      undefined,
      deps(source),
    );
    expect(document.status).toBe(200);
    expectPublicHeaders(document);
    const csp = document.headers.get("content-security-policy") ?? "";
    expect(csp).toContain("sandbox allow-scripts");
    expect(csp).toContain(`script-src ${ORIGIN}/api/studio/content/${SLUG}/assets/`);
    expect(csp).toContain("form-action 'none'");
    expect(csp).toContain("connect-src 'none'");
    expect(document.headers.get("cache-control")).toContain("s-maxage=60");
    expect(await document.text()).toContain("<!doctype html>");
    const asset = await handleContent(
      get(`/api/studio/content/${SLUG}/assets/kit.js`, { "sec-fetch-dest": "script" }),
      SLUG,
      ["assets", "kit.js"],
      deps(source),
    );
    expect(asset.status).toBe(200);
    expect(asset.headers.get("content-type")).toContain("javascript");
  });

  it("refuses the framed content URL opened top-level, by fetch, or as a script", async () => {
    const source = reader(pageFor());
    const topLevel = await handleContent(
      get(`/api/studio/content/${SLUG}/`, { "sec-fetch-dest": "document" }),
      SLUG,
      undefined,
      deps(source),
    );
    expect(topLevel.status).toBe(403);
    expect(await topLevel.text()).toContain(`${ORIGIN}/p/${SLUG}`);
    const fetched = await handleContent(
      get(`/api/studio/content/${SLUG}/`, { "sec-fetch-dest": "empty" }),
      SLUG,
      undefined,
      deps(source),
    );
    expect(fetched.status).toBe(404);
    const documentAsScript = await handleContent(
      get(`/api/studio/content/${SLUG}/index.html`, { "sec-fetch-dest": "iframe" }),
      SLUG,
      ["index.html"],
      deps(source),
    );
    expect(documentAsScript.status).toBe(200);
    const assetAsDocument = await handleContent(
      get(`/api/studio/content/${SLUG}/assets/kit.js`, { "sec-fetch-dest": "iframe" }),
      SLUG,
      ["assets", "kit.js"],
      deps(source),
    );
    expect(assetAsDocument.status).toBe(404);
  });

  it("withholds a page whose bytes changed under the same kit version", async () => {
    const page = { ...pageFor(), outputHash: "f".repeat(64) };
    const response = await handleContent(
      get(`/api/studio/content/${SLUG}/`, { "sec-fetch-dest": "iframe" }),
      SLUG,
      undefined,
      deps(reader(page)),
    );
    expect(response.status).toBe(404);
  });

  it("re-gates a page after a kit update and serves it only if it still passes", async () => {
    const response = await handleContent(
      get(`/api/studio/content/${SLUG}/`, { "sec-fetch-dest": "iframe" }),
      SLUG,
      undefined,
      deps(reader(pageFor()), createFakeCompiler(undefined, { kitVersion: "0.0.2" })),
    );
    expect(response.status).toBe(200);
  });

  it("records a same-origin report by normalised address and redirects to the shell", async () => {
    const source = reader(pageFor());
    const response = await handleReport(
      new Request(`${ORIGIN}/r/${SLUG}`, {
        method: "POST",
        headers: {
          "sec-fetch-site": "same-origin",
          "content-type": "application/x-www-form-urlencoded",
          "x-forwarded-for": "2001:db8:1:2:aaaa::1, 10.0.0.1",
        },
        body: "reason=phishing&note=asks+for+a+password",
      }),
      SLUG,
      deps(source),
    );
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe(`/p/${SLUG}?report=recorded`);
    expect(source.reports).toEqual([
      {
        slug: SLUG,
        reporter: "2001:db8:1:2::/64",
        reason: "phishing",
        note: "asks for a password",
      },
    ]);
  });

  it("refuses a cross-site report, a bad reason and an unknown address", async () => {
    const source = reader(pageFor());
    const crossSite = await handleReport(
      new Request(`${ORIGIN}/r/${SLUG}`, {
        method: "POST",
        headers: {
          "sec-fetch-site": "cross-site",
          "content-type": "application/x-www-form-urlencoded",
        },
        body: "reason=phishing",
      }),
      SLUG,
      deps(source),
    );
    expect(crossSite.status).toBe(403);
    const invalid = await handleReport(
      new Request(`${ORIGIN}/r/${SLUG}`, {
        method: "POST",
        headers: {
          "sec-fetch-site": "same-origin",
          "content-type": "application/x-www-form-urlencoded",
          "x-forwarded-for": "198.51.100.9",
        },
        body: "reason=because",
      }),
      SLUG,
      deps(source),
    );
    expect(invalid.headers.get("location")).toBe(`/p/${SLUG}?report=invalid`);
    expect(source.reports).toEqual([]);
  });

  it("says when reports are limited", async () => {
    const source = reader(pageFor(), { recorded: false, suspended: false, limited: true });
    const response = await handleReport(
      new Request(`${ORIGIN}/r/${SLUG}`, {
        method: "POST",
        headers: {
          "sec-fetch-site": "same-origin",
          "content-type": "application/x-www-form-urlencoded",
          "x-forwarded-for": "198.51.100.9",
        },
        body: "reason=scam",
      }),
      SLUG,
      deps(source),
    );
    expect(response.headers.get("location")).toBe(`/p/${SLUG}?report=limited`);
    const shell = await handleShell(get(`/p/${SLUG}?report=limited`), SLUG, deps(source));
    expect(shell.headers.get("cache-control")).toBe("no-store");
    expect(await shell.text()).toContain("as many reports as one day allows");
  });

  it("answers 503 while the kit or the reader is not configured", async () => {
    const response = await handleContent(
      get(`/api/studio/content/${SLUG}/`, { "sec-fetch-dest": "iframe" }),
      SLUG,
      undefined,
      {
        reader: () => reader(pageFor()),
        kit: () => {
          throw new StudioNotImplementedError("kit compiler");
        },
      },
    );
    expect(response.status).toBe(503);
    expectPublicHeaders(response);
  });

  it("disallows every crawler and sends noindex on every response", async () => {
    const robots = robotsResponse();
    expect(await robots.text()).toBe(PUBLIC_ROBOTS_TXT);
    expectPublicHeaders(robots);
    const configured = Object.fromEntries(EVERY_RESPONSE.map(({ key, value }) => [key, value]));
    for (const [name, value] of Object.entries(PUBLIC_ORIGIN_HEADERS))
      expect(configured[name]).toBe(value);
  });
});
