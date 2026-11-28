import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

import { STUDIO_COPY, type FrameSource } from "@delegate/studio";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import {
  bridgeScope,
  frameSrc,
  frameTitle,
  isKitNewer,
  msUntilRefresh,
  parseFrameSource,
} from "@/lib/studio-preview/frame";

import { interstitialCopy, LinkInterstitial } from "./link-interstitial";
import { PreviewFrame, type PreviewFrameProps } from "./preview-frame";

const TOKEN = `v1.${"a".repeat(40)}.${"b".repeat(43)}`;
const SLUG = "AbCdEfGhIjKlMnOpQrStUv";
const PAGES = [
  { pageId: "home", path: "/", file: "index.html", title: "Home" },
  { pageId: "pricing", path: "/pricing", file: "pricing/index.html", title: "Pricing" },
];
const EXPIRES = "2026-11-26T12:15:00.000Z";
const KIT_UPDATED = STUDIO_COPY.kitUpdated.replaceAll("'", "&#x27;");

const PREVIEW: FrameSource = {
  mode: "preview",
  bundle: {
    projectId: "11111111-1111-4111-8111-111111111111",
    versionId: "55555555-5555-4555-8555-000000000001",
    token: TOKEN,
    basePath: `/api/studio/preview/${TOKEN}/`,
    entry: "index.html",
    pages: PAGES,
    outputHash: "c".repeat(64),
    expiresAt: EXPIRES,
  },
};

const HOSTED: FrameSource = {
  mode: "hosted",
  bundle: {
    slug: SLUG,
    basePath: `/api/studio/content/${SLUG}/`,
    entry: "index.html",
    pages: PAGES,
    outputHash: "c".repeat(64),
    kitVersion: "1.2.0",
    expiresAt: EXPIRES,
  },
};

function render(props: Partial<PreviewFrameProps> & { source: FrameSource | null }): string {
  return renderToStaticMarkup(
    createElement(PreviewFrame, { path: "/", width: "desktop", selectable: false, ...props }),
  );
}

function iframeOf(html: string): Record<string, string> {
  const tag = /<iframe\b([^>]*)>/.exec(html)?.[1];
  expect(tag, "an iframe is rendered").toBeDefined();
  return Object.fromEntries(
    [...(tag ?? "").matchAll(/([a-zA-Z-]+)="([^"]*)"/g)].map((match) => [
      (match[1] ?? "").toLowerCase(),
      match[2] ?? "",
    ]),
  );
}

describe("PreviewFrame", () => {
  it("renders the same sandboxed iframe for a preview and for a shared page", () => {
    const preview = iframeOf(render({ source: PREVIEW }));
    const hosted = iframeOf(render({ source: HOSTED }));
    for (const frame of [preview, hosted]) {
      expect(frame.sandbox).toBe("allow-scripts");
      expect(frame.referrerpolicy).toBe("no-referrer");
      expect(frame.title).not.toBe("");
      expect(frame.allow).toContain("camera &#x27;none&#x27;");
    }
    expect(preview.src).toBe(`/api/studio/preview/${TOKEN}/index.html`);
    expect(hosted.src).toBe(`/api/studio/content/${SLUG}/index.html`);
    const { src: _p, title: _pt, "data-mode": _pm, ...previewRest } = preview;
    const { src: _h, title: _ht, "data-mode": _hm, ...hostedRest } = hosted;
    expect(previewRest).toEqual(hostedRest);
    expect(preview.title).toBe("Preview: Home");
    expect(hosted.title).toBe("Shared page: Home");
  });

  it("opens the page that matches the path, and the entry for an unknown path", () => {
    expect(iframeOf(render({ source: PREVIEW, path: "/pricing" })).src).toBe(
      `/api/studio/preview/${TOKEN}/pricing/index.html`,
    );
    expect(iframeOf(render({ source: HOSTED, path: "/nowhere" })).src).toBe(
      `/api/studio/content/${SLUG}/index.html`,
    );
  });

  it("sets the device width presets", () => {
    expect(render({ source: PREVIEW, width: "phone" })).toContain("width:390px");
    expect(render({ source: PREVIEW, width: "tablet" })).toContain("width:768px");
    expect(iframeOf(render({ source: PREVIEW, width: "desktop" })).class).toContain("w-full");
  });

  it("shows a designed loading state until the frame has loaded", () => {
    const html = render({ source: PREVIEW });
    expect(html).toContain("Loading the preview");
    expect(render({ source: HOSTED })).toContain("Loading the shared page");
  });

  it("says when the kit is newer than the version's, and only then", () => {
    expect(
      render({ source: PREVIEW, versionKitVersion: "1.0.0", currentKitVersion: "1.1.0" }),
    ).toContain(KIT_UPDATED);
    expect(render({ source: HOSTED, versionKitVersion: "1.1.9" })).toContain(KIT_UPDATED);
    expect(
      render({ source: PREVIEW, versionKitVersion: "1.1.0", currentKitVersion: "1.1.0" }),
    ).not.toContain(KIT_UPDATED);
    expect(render({ source: PREVIEW, versionKitVersion: "1.0.0" })).not.toContain(KIT_UPDATED);
  });

  it("shows an honest empty state before the first version, and an error for a bad source", () => {
    const empty = render({ source: null });
    expect(empty).toContain("No preview yet");
    expect(empty).not.toContain("<iframe");
    const forged = {
      mode: "preview",
      bundle: { ...PREVIEW.bundle, basePath: "https://evil.example/" },
    } as unknown as FrameSource;
    const bad = render({ source: forged });
    expect(bad).toContain("This preview cannot be shown");
    expect(bad).not.toContain("<iframe");
  });
});

describe("frame helpers", () => {
  it("only accept bundles under the content routes", () => {
    expect(parseFrameSource(PREVIEW)).toEqual(PREVIEW);
    expect(
      parseFrameSource({ ...HOSTED, bundle: { ...HOSTED.bundle, entry: "../../api/runs" } }),
    ).toBeNull();
    expect(
      parseFrameSource({ ...HOSTED, bundle: { ...HOSTED.bundle, basePath: "/api/runs/" } }),
    ).toBeNull();
  });

  it("build the src, the title and the bridge scope from the bundle", () => {
    expect(frameSrc(HOSTED, "/pricing")).toBe(`/api/studio/content/${SLUG}/pricing/index.html`);
    expect(frameTitle(PREVIEW, "/missing")).toBe("Preview");
    expect(bridgeScope(PREVIEW)).toEqual({
      mode: "preview",
      projectId: "11111111-1111-4111-8111-111111111111",
      token: TOKEN,
    });
    expect(bridgeScope(HOSTED)).toEqual({ mode: "hosted", slug: SLUG });
    expect(bridgeScope(null)).toBeNull();
  });

  it("compare kit versions numerically", () => {
    expect(isKitNewer("1.10.0", "1.9.9")).toBe(true);
    expect(isKitNewer("1.9.9", "1.10.0")).toBe(false);
    expect(isKitNewer("2.0.0", "2.0.0")).toBe(false);
    expect(isKitNewer("x", "1.0.0")).toBe(false);
    expect(isKitNewer(undefined, "1.0.0")).toBe(false);
  });

  it("refresh a bundle before its token expires only when someone can fetch a new one", () => {
    const now = Date.parse(EXPIRES) - 60_000;
    expect(msUntilRefresh(EXPIRES, now, true)).toBe(30_000);
    expect(msUntilRefresh(EXPIRES, now, false)).toBe(60_000);
  });
});

describe("LinkInterstitial", () => {
  it("shows the full address and asks before leaving", () => {
    const link = {
      kind: "external" as const,
      href: "https://booking.example.com/very/long/path?ref=studio",
      host: "booking.example.com",
    };
    expect(interstitialCopy(link, "preview").title).toBe("Leave for booking.example.com?");
    expect(interstitialCopy(link, "hosted").body).toContain("This shared page");
    expect(
      interstitialCopy({ kind: "mailto", href: "mailto:a@example.com" }, "preview").action,
    ).toBe("Open mail app");
    const html = renderToStaticMarkup(
      createElement(LinkInterstitial, { link, mode: "preview", onClose: () => undefined }),
    );
    expect(html).toContain(link.href.replaceAll("&", "&amp;"));
    expect(html).toContain("Stay here");
    expect(html).toContain("Open in a new tab");
  });
});

const ROOT = path.join(import.meta.dirname, "..", "..", "..", "..", "..");
const OWNED = [
  "apps/web/src/server/studio/preview-api.ts",
  "apps/web/src/server/studio/preview-api.test.ts",
  "apps/web/src/app/api/studio/preview",
  "apps/web/src/app/api/studio/content",
  "apps/web/src/components/studio-preview",
  "apps/web/src/lib/studio-preview",
  "apps/web/e2e/studio-isolation.spec.ts",
  "packages/evals/src/redteam/targets/studio-preview.ts",
  "packages/evals/datasets/redteam/v3/studio-preview.jsonl",
];

function files(entry: string): string[] {
  const full = path.join(ROOT, entry);
  if (statSync(full).isFile()) return [full];
  return readdirSync(full, { withFileTypes: true }).flatMap((child) =>
    files(path.join(entry, child.name)),
  );
}

describe("the preview-isolation workstream's files", () => {
  it("never contain an inline document, a same-origin grant, inline styles or scripts, or a CORS grant", () => {
    const forbidden = [
      ["src", "doc"],
      ["allow-same", "-origin"],
      ["'unsafe", "-inline'"],
      ["access-control-allow", "-origin"],
    ].map((parts) => parts.join(""));
    const scanned = OWNED.flatMap(files);
    expect(scanned.length).toBeGreaterThan(10);
    for (const file of scanned) {
      const text = readFileSync(file, "utf8").toLowerCase();
      for (const pattern of forbidden)
        expect(text.includes(pattern), `${path.relative(ROOT, file)} contains ${pattern}`).toBe(
          false,
        );
    }
  });
});
