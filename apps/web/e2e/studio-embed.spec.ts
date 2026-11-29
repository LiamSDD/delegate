import { EMBED_COPY, type BuildFile, type ResolvedEmbed } from "@delegate/studio";
import { embedOutputHash, sha256Hex } from "@delegate/studio/node";
import {
  createFakeChecker,
  createFakeCompiler,
  createFakePublishGate,
} from "@delegate/studio/testing";
import { expect, test, type BrowserContext, type Request as PageRequest } from "@playwright/test";

import { embedLoaderScript } from "../../public-sites/src/lib/embed-loader";
import { handleEmbedContent } from "../../public-sites/src/lib/embeds";

const PUBLIC = "https://embed.test";
const ALLOWED = "https://allowed.test";
const OTHER = "https://other.test";
const EMBED = "7e7e7e7e-1111-4111-8111-111111111111";
const CDN_SECONDS = 60;

function file(path: string, content: string, mediaType: string): BuildFile {
  const bytes = new TextEncoder().encode(content);
  return { path, mediaType, bytes, sha256: sha256Hex(bytes) };
}

const FILES = [
  file(
    "index.html",
    '<!doctype html><html><body style="margin:0"><main style="height:900px">Book a walk</main><script src="./assets/app.js"></script></body></html>',
    "text/html; charset=utf-8",
  ),
  file(
    "assets/app.js",
    `parent.postMessage({ type: "delegate-embed:resize", embedId: ${JSON.stringify(EMBED)}, height: 900 }, "*");`,
    "text/javascript; charset=utf-8",
  ),
];

const ACTIVE: ResolvedEmbed = {
  embedId: EMBED,
  projectId: "7e7e7e7e-2222-4222-8222-222222222222",
  kind: "static",
  origins: [ALLOWED],
  outputHash: embedOutputHash(FILES),
  deploymentUrl: null,
};

interface Origin {
  revoked: boolean;
  clock: number;
  cache: Map<
    string,
    { until: number; status: number; headers: Record<string, string>; body: Buffer }
  >;
}

function deps(state: Origin) {
  const live = () => (state.revoked ? null : ACTIVE);
  return {
    reader: () => ({
      resolve: () => Promise.resolve(null),
      report: () => Promise.resolve({ recorded: false, suspended: false, limited: false }),
      access: () => Promise.resolve({ visible: true, counted: false }),
      resolveEmbed: (id: string) => Promise.resolve(live()?.embedId === id ? ACTIVE : null),
      readEmbedFile: (id: string, path: string) =>
        Promise.resolve(
          live()?.embedId === id ? (FILES.find((entry) => entry.path === path) ?? null) : null,
        ),
      countEmbedView: () => Promise.resolve(false),
    }),
    kit: () => ({
      compiler: createFakeCompiler(),
      checker: createFakeChecker(),
      gate: createFakePublishGate(),
    }),
  };
}

async function destination(request: PageRequest): Promise<string> {
  const sent = (await request.allHeaders())["sec-fetch-dest"];
  if (sent !== undefined) return sent;
  if (request.resourceType() === "script") return "script";
  if (request.resourceType() === "stylesheet") return "style";
  return request.frame().parentFrame() === null ? "document" : "iframe";
}

function sharedMaxAge(cacheControl: string | null): number {
  const match = /s-maxage=(\d+)/.exec(cacheControl ?? "");
  return match === null ? 0 : Number(match[1]);
}

async function servePublicOrigin(context: BrowserContext, state: Origin): Promise<void> {
  await context.route(`${PUBLIC}/**`, async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.pathname === "/embed.js") {
      await route.fulfill({
        status: 200,
        contentType: "text/javascript; charset=utf-8",
        headers: { "cross-origin-resource-policy": "cross-origin" },
        body: embedLoaderScript(PUBLIC),
      });
      return;
    }
    const cached = state.cache.get(url.href);
    if (cached !== undefined && cached.until > state.clock) {
      await route.fulfill({ status: cached.status, headers: cached.headers, body: cached.body });
      return;
    }
    const match = /^\/e\/([^/]+)\/(.*)$/.exec(url.pathname);
    if (match === null) {
      await route.fulfill({ status: 404, body: "Not found.\n" });
      return;
    }
    const rest = match[2] ?? "";
    const response = await handleEmbedContent(
      new Request(url, {
        method: request.method(),
        headers: { "sec-fetch-dest": await destination(request) },
      }),
      match[1] ?? "",
      rest === "" ? undefined : rest.split("/"),
      deps(state),
    );
    const headers = Object.fromEntries(response.headers.entries());
    const body = Buffer.from(await response.arrayBuffer());
    const seconds = sharedMaxAge(response.headers.get("cache-control"));
    if (seconds > 0)
      state.cache.set(url.href, {
        until: state.clock + seconds,
        status: response.status,
        headers,
        body,
      });
    await route.fulfill({ status: response.status, headers, body });
  });
}

function hostPage(title: string): string {
  return `<!doctype html><html><head><title>${title}</title></head><body><h1>${title}</h1><script src="${PUBLIC}/embed.js" data-embed="${EMBED}" async></script></body></html>`;
}

async function serveHosts(context: BrowserContext): Promise<void> {
  for (const origin of [ALLOWED, OTHER])
    await context.route(`${origin}/**`, (route) =>
      route.fulfill({ contentType: "text/html; charset=utf-8", body: hostPage(origin) }),
    );
}

function origin(): Origin {
  return { revoked: false, clock: 0, cache: new Map() };
}

test.describe("embed.js on the sites an owner lists", () => {
  test("a listed site shows the embed and the frame resizes to its content", async ({
    page,
    context,
  }) => {
    const state = origin();
    await servePublicOrigin(context, state);
    await serveHosts(context);
    await page.goto(`${ALLOWED}/`);
    const frame = page.locator(`[data-delegate-embed="${EMBED}"] iframe`);
    await expect(frame).toHaveAttribute("sandbox", "allow-scripts");
    await expect(frame).toHaveAttribute("title", EMBED_COPY.frameTitle);
    await expect(
      page.frameLocator(`[data-delegate-embed="${EMBED}"] iframe`).locator("main"),
    ).toHaveText("Book a walk");
    await expect(frame).toHaveCSS("height", "900px");
  });

  test("a site the owner did not list sees the notice and never the content", async ({
    page,
    context,
  }) => {
    const state = origin();
    await servePublicOrigin(context, state);
    await serveHosts(context);
    await page.goto(`${OTHER}/`);
    const box = page.locator(`[data-delegate-embed="${EMBED}"]`);
    await expect(box).toHaveText(EMBED_COPY.notAllowed);
    await expect(box.locator("iframe")).toHaveCount(0);
  });

  test("after a revocation the sites show nothing once the 60 second cache has passed", async ({
    page,
    context,
  }) => {
    const state = origin();
    await servePublicOrigin(context, state);
    await serveHosts(context);
    await page.goto(`${ALLOWED}/`);
    await expect(page.locator(`[data-delegate-embed="${EMBED}"] iframe`)).toHaveCount(1);
    state.revoked = true;
    state.clock += CDN_SECONDS + 1;
    await page.reload();
    const box = page.locator(`[data-delegate-embed="${EMBED}"]`);
    await expect(box).toHaveText(EMBED_COPY.unavailable);
    await expect(box.locator("iframe")).toHaveCount(0);
    const direct = await handleEmbedContent(
      new Request(`${PUBLIC}/e/${EMBED}/`, { headers: { "sec-fetch-dest": "iframe" } }),
      EMBED,
      undefined,
      deps(state),
    );
    expect(direct.status).toBe(404);
    expect(await direct.text()).toContain(EMBED_COPY.revoked);
  });
});
