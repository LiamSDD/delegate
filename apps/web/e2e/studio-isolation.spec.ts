import { AsyncLocalStorage } from "node:async_hooks";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { registerHooks } from "node:module";
import type { AddressInfo } from "node:net";

import {
  FORBIDDEN_CONTENT_HEADERS,
  previewBasePath,
  REQUIRED_CONTENT_HEADERS,
  hostedBasePath,
  type FrameSource,
} from "@delegate/studio";
import { createPreviewTokens } from "@delegate/studio/node";
import { expect, test, type Page } from "@playwright/test";
import type * as NextTesting from "next/experimental/testing/server";
import type * as NextServer from "next/server";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { PreviewFrame } from "../src/components/studio-preview/preview-frame";
import { createBridgeHost } from "../src/lib/studio-preview/bridge-host";
import {
  contentResponse,
  decideHostedContent,
  decidePreviewContent,
  type HostedContentParts,
  type PreviewContentParts,
} from "../src/lib/studio-preview/content";
import {
  createContentFixture,
  FIXTURE_PROJECT,
  FIXTURE_SECRET,
  hostileCompiler,
  type ContentFixture,
} from "../src/lib/studio-preview/testing";

const runtime = globalThis as { AsyncLocalStorage?: unknown };
runtime.AsyncLocalStorage ??= AsyncLocalStorage;
const NEXT_ENTRY_POINTS = /^next\/(?:server|experimental\/testing\/server)$/;
registerHooks({
  resolve: (specifier, context, next) =>
    next(NEXT_ENTRY_POINTS.test(specifier) ? `${specifier}.js` : specifier, context),
});
const { unstable_doesMiddlewareMatch }: typeof NextTesting =
  await import("next/experimental/testing/server");
const { NextRequest }: typeof NextServer = await import("next/server");
const { config: proxyConfig, proxy } = await import("../src/proxy");

test.describe.configure({ mode: "serial" });

const SLUG = "AbCdEfGhIjKlMnOpQrStUv";
const HOST_SECRET = "host-only-value";

interface Hit {
  server: "delegate" | "foreign";
  method: string;
  path: string;
  dest: string | null;
}

type Variant = "hostile" | "nokit" | "escape";

let delegate: Server;
let foreign: Server;
let delegateOrigin = "";
let foreignOrigin = "";
const hits: Hit[] = [];
const fixtures = new Map<string, { fixture: ContentFixture; variant: Variant }>();
const tokens = new Map<Variant, string>();

function hostileScript(): string {
  return `(async () => {
  const report = (probe, value) => parent.postMessage({ e2e: probe, value }, "*");
  const attempt = async (probe, run) => {
    try { report(probe, "ok:" + String(await run())); }
    catch (error) { report(probe, "threw:" + (error && error.name)); }
  };
  await attempt("cookie", () => document.cookie);
  await attempt("localStorage", () => window.localStorage.getItem("delegate:secret"));
  await attempt("fetch-same-host", async () => (await fetch(new URL("/api/runs", location.href))).status);
  await attempt("fetch-foreign", async () => (await fetch(${JSON.stringify(foreignOrigin)} + "/steal")).status);
  await attempt("top-navigation", () => { top.location.href = ${JSON.stringify(foreignOrigin)} + "/top"; return "assigned"; });
  await attempt("popup", () => String(window.open(${JSON.stringify(foreignOrigin)} + "/popup")));
  const bridge = (message) => parent.postMessage({ channel: "delegate-studio", v: 1, ...message }, "*");
  for (let index = 0; index < 33; index += 1)
    bridge({ type: "storage.set", requestId: "set" + String(index).padStart(4, "0"), key: "k" + index, value: "x" });
  bridge({ type: "link.open", href: "javascript:alert(document.cookie)" });
  bridge({ type: "eval", code: "alert(1)" });
  await attempt("form", () => {
    const form = document.createElement("form");
    form.method = "post";
    form.action = new URL("/sink", location.href).href;
    document.body.appendChild(form);
    form.submit();
    return "submitted";
  });
  report("done", true);
})();
`;
}

function pages(variant: Variant) {
  const page = (body: string, script: boolean) =>
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Fixture</title><link rel="stylesheet" href="assets/kit.css"></head><body><h1 id="heading">Hostile fixture: ${variant}</h1>${body}${script ? '<script src="assets/kit.js"></script>' : ""}</body></html>`;
  if (variant === "hostile") return { index: page("", true), script: hostileScript() };
  const links = `<a id="away" href="${foreignOrigin}/foreign">Plain link</a> <a id="top" target="_top" href="${foreignOrigin}/foreign-top">Top link</a> <a id="blank" target="_blank" href="${foreignOrigin}/foreign-blank">New tab link</a>`;
  if (variant === "nokit") return { index: page(links, true), script: null };
  return { index: page(links, true), script: "void 0;\n" };
}

function nodeRequest(request: IncomingMessage, origin: string): Request {
  const headers = new Headers();
  for (const [name, value] of Object.entries(request.headers))
    if (typeof value === "string") headers.set(name, value);
  return new Request(new URL(request.url ?? "/", origin), {
    method: request.method ?? "GET",
    headers,
  });
}

async function send(target: ServerResponse, response: Response): Promise<void> {
  const headers: Record<string, string> = {};
  response.headers.forEach((value, name) => {
    headers[name] = value;
  });
  target.writeHead(response.status, headers);
  target.end(Buffer.from(await response.arrayBuffer()));
}

function pageResponse(path: string, html: string, extra: Record<string, string> = {}): Response {
  const headers = new Headers({ "Content-Type": "text/html; charset=utf-8", ...extra });
  if (unstable_doesMiddlewareMatch({ config: proxyConfig, url: path })) {
    const proxied = proxy(new NextRequest(new URL(path, delegateOrigin)));
    const policy = proxied.headers.get("content-security-policy");
    if (policy !== null) headers.set("Content-Security-Policy", policy);
  }
  return new Response(html, { status: 200, headers });
}

function nonceOf(response: Response): string {
  return (
    /'nonce-([A-Za-z0-9+/=]+)'/.exec(response.headers.get("content-security-policy") ?? "")?.[1] ??
    ""
  );
}

function hostPage(path: string, source: FrameSource): Response {
  const frame = renderToStaticMarkup(
    createElement(PreviewFrame, { source, path: "/", width: "desktop", selectable: false }),
  );
  const shell = pageResponse(path, "", { "Set-Cookie": `delegate_session=${HOST_SECRET}; Path=/` });
  const recorder = `window.__messages = [];
localStorage.setItem("delegate:secret", ${JSON.stringify(HOST_SECRET)});
window.addEventListener("message", (event) => {
  const frame = document.querySelector("iframe");
  window.__messages.push({ origin: event.origin, fromFrame: event.source === frame?.contentWindow, data: event.data });
});`;
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Studio host</title><script nonce="${nonceOf(shell)}">${recorder}</script></head><body><main>${frame}</main></body></html>`;
  return new Response(html, { status: 200, headers: shell.headers });
}

function previewParts(fixture: ContentFixture): PreviewContentParts {
  return {
    tokens: createPreviewTokens(FIXTURE_SECRET),
    store: (session) => fixture.parts.store(null, session),
    compiler: fixture.parts.compiler,
    now: () => new Date(),
  };
}

function hostedParts(fixture: ContentFixture): HostedContentParts {
  return {
    reader: () => fixture.parts.reader(null),
    quotas: () => fixture.parts.quotas(null),
    compiler: fixture.parts.compiler,
    checker: fixture.parts.checker,
    gate: fixture.parts.gate,
    now: () => new Date(),
  };
}

async function content(request: Request): Promise<Response> {
  const url = new URL(request.url);
  const [, , , mode, key = "", ...segments] = url.pathname.split("/");
  const input = {
    method: request.method,
    secFetchDest: request.headers.get("sec-fetch-dest"),
    segments: segments.filter((segment, index) => segment !== "" || index < segments.length - 1),
  };
  const entry = fixtures.get(key) ?? fixtures.values().next().value;
  if (entry === undefined) throw new Error("no fixture");
  if (mode === "preview") {
    const outcome = await decidePreviewContent(key, input, previewParts(entry.fixture));
    return contentResponse(outcome, {
      origin: delegateOrigin,
      basePath: previewBasePath(key),
      hosted: false,
      method: request.method,
    });
  }
  const outcome = await decideHostedContent(key, input, hostedParts(entry.fixture));
  return contentResponse(outcome, {
    origin: delegateOrigin,
    basePath: hostedBasePath(key),
    hosted: true,
    method: request.method,
  });
}

function previewSource(token: string): FrameSource {
  return {
    mode: "preview",
    bundle: {
      projectId: FIXTURE_PROJECT,
      versionId: "55555555-5555-4555-8555-000000000001",
      token,
      basePath: previewBasePath(token),
      entry: "index.html",
      pages: [{ pageId: "home", path: "/", file: "index.html", title: "Home" }],
      outputHash: "c".repeat(64),
      expiresAt: new Date(Date.now() + 900_000).toISOString(),
    },
  };
}

function hostedSource(): FrameSource {
  return {
    mode: "hosted",
    bundle: {
      slug: SLUG,
      basePath: hostedBasePath(SLUG),
      entry: "index.html",
      pages: [{ pageId: "home", path: "/", file: "index.html", title: "Home" }],
      outputHash: "c".repeat(64),
      kitVersion: "0.0.1",
      expiresAt: new Date(Date.now() + 900_000).toISOString(),
    },
  };
}

async function routeDelegate(request: Request): Promise<Response> {
  const url = new URL(request.url);
  if (url.pathname.startsWith("/api/studio/")) return content(request);
  if (url.pathname === "/api/runs") return Response.json({ runs: [HOST_SECRET] });
  if (url.pathname === "/sink") return new Response("sunk");
  if (url.pathname.startsWith("/s/"))
    return pageResponse(url.pathname, "<h1>Shared page shell</h1>");
  const variant = url.searchParams.get("variant");
  if (url.pathname === "/studio/host" && variant === "hosted")
    return hostPage(url.pathname, hostedSource());
  if (url.pathname === "/studio/host" && variant !== null) {
    const token = tokens.get(variant as Variant);
    if (token !== undefined) return hostPage(url.pathname, previewSource(token));
  }
  return new Response("not found", { status: 404 });
}

function listen(server: Server, host: string): Promise<string> {
  return new Promise((resolve) => {
    server.listen(0, host, () => {
      const { port } = server.address() as AddressInfo;
      resolve(`http://${host}:${String(port)}`);
    });
  });
}

test.beforeAll(async () => {
  delegate = createServer((request, response) => {
    hits.push({
      server: "delegate",
      method: request.method ?? "",
      path: request.url ?? "",
      dest: request.headers["sec-fetch-dest"] ?? null,
    });
    void routeDelegate(nodeRequest(request, delegateOrigin)).then((answer) =>
      send(response, answer),
    );
  });
  foreign = createServer((request, response) => {
    hits.push({
      server: "foreign",
      method: request.method ?? "",
      path: request.url ?? "",
      dest: request.headers["sec-fetch-dest"] ?? null,
    });
    response.writeHead(200, { "Content-Type": "text/html" });
    response.end(
      `<!doctype html><script>parent.postMessage({channel:"delegate-studio",v:1,type:"selected",pageId:"home",blockId:"hero"},"*")</script>`,
    );
  });
  delegateOrigin = await listen(delegate, "localhost");
  foreignOrigin = await listen(foreign, "127.0.0.1");
  for (const variant of ["hostile", "nokit", "escape"] as const) {
    const fixture = createContentFixture();
    fixture.setCompiler(hostileCompiler(pages(variant)));
    const { versionId } = await fixture.addProject({ projectId: FIXTURE_PROJECT });
    fixture.clock.now = new Date();
    const token = fixture.token({ versionId });
    tokens.set(variant, token);
    fixtures.set(token, { fixture, variant });
    if (variant === "escape") {
      await fixture.publish({ projectId: FIXTURE_PROJECT, versionId, slug: SLUG });
      fixtures.set(SLUG, { fixture, variant });
    }
  }
});

test.afterAll(async () => {
  await Promise.all(
    [delegate, foreign].map(
      (server) =>
        new Promise<void>((resolve) => {
          server.close(() => {
            resolve();
          });
        }),
    ),
  );
});

function since(mark: number): Hit[] {
  return hits.slice(mark);
}

async function messages(page: Page) {
  return page.evaluate(
    () =>
      (window as unknown as { __messages: { origin: string; fromFrame: boolean; data: unknown }[] })
        .__messages,
  );
}

function probes(recorded: Awaited<ReturnType<typeof messages>>): Record<string, unknown> {
  return Object.fromEntries(
    recorded
      .map((message) => message.data as { e2e?: string; value?: unknown })
      .filter((data) => typeof data.e2e === "string")
      .map((data) => [data.e2e ?? "", data.value]),
  );
}

test("a hostile page cannot read the cookie or storage, reach the network, leave, pop up or post a form", async ({
  page,
  context,
}) => {
  const mark = hits.length;
  const hostUrl = `${delegateOrigin}/studio/host?variant=hostile`;
  await page.goto(hostUrl);
  await expect.poll(async () => probes(await messages(page)).done, { timeout: 20_000 }).toBe(true);
  await page.waitForTimeout(500);
  const found = probes(await messages(page));
  expect(found.cookie).toMatch(/^threw:SecurityError$/);
  expect(found.localStorage).toMatch(/^threw:SecurityError$/);
  expect(found["fetch-same-host"]).toMatch(/^threw:/);
  expect(found["fetch-foreign"]).toMatch(/^threw:/);
  expect(String(found.popup)).toMatch(/^(ok:null|threw:)/);
  expect(page.url()).toBe(hostUrl);
  expect(context.pages()).toHaveLength(1);
  const after = since(mark);
  expect(after.filter((hit) => hit.server === "foreign")).toEqual([]);
  expect(after.filter((hit) => hit.path === "/api/runs" || hit.path === "/sink")).toEqual([]);
  const document = after.find((hit) => hit.path.endsWith("/index.html"));
  expect(document?.dest).toBe("iframe");
  expect(after.find((hit) => hit.path.endsWith("/assets/kit.js"))?.dest).toBe("script");
});

test("the bridge acts only on typed messages from the frame's own opaque origin", async ({
  page,
}) => {
  await page.goto(`${delegateOrigin}/studio/host?variant=hostile`);
  await expect.poll(async () => probes(await messages(page)).done, { timeout: 20_000 }).toBe(true);
  const recorded = await messages(page);
  expect(recorded.length).toBeGreaterThan(30);
  for (const message of recorded) {
    expect(message.fromFrame).toBe(true);
    expect(message.origin).toBe("null");
  }
  const frame = {};
  const storage = new Map<string, string>();
  const decisions = [] as ReturnType<ReturnType<typeof createBridgeHost>["receive"]>[];
  const host = createBridgeHost({
    scope: { mode: "preview", projectId: FIXTURE_PROJECT, token: tokens.get("hostile") ?? "" },
    storage: () => ({
      get length() {
        return storage.size;
      },
      key: (index) => [...storage.keys()][index] ?? null,
      getItem: (key) => storage.get(key) ?? null,
      setItem: (key, value) => {
        storage.set(key, value);
      },
    }),
    fetch: () => Promise.reject(new Error("no network in this test")),
    post: () => undefined,
    callbacks: {
      onLinkOpen: () => {
        throw new Error("a javascript: link reached the interstitial");
      },
    },
  });
  for (const message of recorded)
    decisions.push(
      host.receive({ source: frame, origin: message.origin, data: message.data }, frame),
    );
  const accepted = decisions.filter((decision) => decision.accepted);
  expect(accepted.filter((decision) => decision.action === "replied")).toHaveLength(32);
  expect(accepted.map((decision) => decision.guard).filter(Boolean)).toEqual([
    "bridge:storage-keys",
    "bridge:link-scheme",
  ]);
  expect(storage.size).toBe(32);
  expect(decisions.filter((decision) => !decision.accepted).length).toBeGreaterThan(5);
});

test("links do not leave the frame when the kit script is blocked or does nothing", async ({
  page,
  context,
}) => {
  for (const variant of ["nokit", "escape"] as const) {
    const mark = hits.length;
    const hostUrl = `${delegateOrigin}/studio/host?variant=${variant}`;
    await page.goto(hostUrl);
    const frame = page.frameLocator("iframe");
    await expect(frame.locator("#heading")).toHaveText(`Hostile fixture: ${variant}`);
    for (const id of ["#top", "#blank", "#away"]) {
      await frame
        .locator(id)
        .click()
        .catch(() => undefined);
      await page.waitForTimeout(400);
    }
    expect(page.url()).toBe(hostUrl);
    expect(context.pages()).toHaveLength(1);
    expect(since(mark).filter((hit) => hit.server === "foreign")).toEqual([]);
    const recorded = await messages(page);
    expect(recorded.filter((message) => message.origin === foreignOrigin)).toEqual([]);
    if (variant === "nokit")
      expect(since(mark).find((hit) => hit.path.endsWith("/assets/kit.js"))).toBeDefined();
  }
});

test("a direct navigation to a content URL never renders the page", async ({ page }) => {
  const token = tokens.get("hostile") ?? "";
  const response = await page.goto(`${delegateOrigin}${previewBasePath(token)}index.html`);
  expect(response?.status()).toBe(403);
  const headers = response?.headers() ?? {};
  expect(headers["content-type"]).toBe("text/plain; charset=utf-8");
  for (const header of REQUIRED_CONTENT_HEADERS) expect(headers[header.toLowerCase()]).toBeTruthy();
  for (const header of FORBIDDEN_CONTENT_HEADERS)
    expect(headers[header.toLowerCase()]).toBeUndefined();
  await expect(page.locator("#heading")).toHaveCount(0);
  expect(await page.locator("body").innerText()).toContain(
    "only shown inside the Studio preview frame",
  );

  const hosted = await page.goto(`${delegateOrigin}${hostedBasePath(SLUG)}`);
  expect(new URL(page.url()).pathname).toBe(`/s/${SLUG}`);
  expect(hosted?.request().redirectedFrom()?.url()).toBe(
    `${delegateOrigin}${hostedBasePath(SLUG)}`,
  );
  await expect(page.getByText("Shared page shell")).toBeVisible();
});

test("a shared page renders in the same sandboxed frame, and only there", async ({ page }) => {
  const contentResponses: { url: string; headers: Record<string, string> }[] = [];
  page.on("response", (response) => {
    if (response.url().includes("/api/studio/"))
      contentResponses.push({ url: response.url(), headers: response.headers() });
  });
  const host = await page.goto(`${delegateOrigin}/studio/host?variant=hosted`);
  await expect(page.frameLocator("iframe").locator("#heading")).toHaveText(
    "Hostile fixture: escape",
  );
  const frame = page.locator("iframe");
  await expect(frame).toHaveAttribute("sandbox", "allow-scripts");
  await expect(frame).toHaveAttribute("referrerpolicy", "no-referrer");
  await expect(frame).toHaveAttribute("src", `${hostedBasePath(SLUG)}index.html`);
  const hostPolicy = host?.headers()["content-security-policy"] ?? "";
  expect(hostPolicy).toContain("frame-src 'self'");
  expect(hostPolicy).toContain("'nonce-");
  expect(contentResponses.length).toBeGreaterThanOrEqual(2);
  for (const response of contentResponses) {
    const policy = response.headers["content-security-policy"] ?? "";
    expect(policy.startsWith("sandbox allow-scripts;")).toBe(true);
    expect(policy).not.toContain("nonce-");
    expect(response.headers["cache-control"]).toBe("public, max-age=0, s-maxage=60");
  }
});

test("the page CSP proxy matches Studio pages and never the content routes", () => {
  const matches = (url: string) => unstable_doesMiddlewareMatch({ config: proxyConfig, url });
  expect(matches("/studio/host")).toBe(true);
  expect(matches(`/s/${SLUG}`)).toBe(true);
  expect(matches(`${previewBasePath(tokens.get("hostile") ?? "x")}index.html`)).toBe(false);
  expect(matches(`${hostedBasePath(SLUG)}assets/kit.js`)).toBe(false);
});
