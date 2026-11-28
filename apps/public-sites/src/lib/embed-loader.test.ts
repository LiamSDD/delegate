import { runInNewContext } from "node:vm";

import {
  clampEmbedHeight,
  EMBED_COPY,
  EMBED_LIMITS,
  EmbedFrameMessageSchema,
  type EmbedMeta,
} from "@delegate/studio";
import { describe, expect, it } from "vitest";

import { EMBED_DEFAULT_HEIGHT, embedLoaderScript, handleEmbedLoader } from "./embed-loader";

const PUBLIC = "https://delegate-sites.example";
const EMBED = "33333333-3333-4333-8333-333333333333";
const OTHER = "33333333-3333-4333-8333-333333333334";
const PAGE = "https://shop.example.com";

class FakeElement {
  readonly attributes = new Map<string, string>();
  readonly style: Record<string, string> = {};
  readonly children: FakeElement[] = [];
  parentNode: FakeElement | null = null;
  readonly contentWindow: object | null;
  private text = "";

  constructor(readonly tagName: string) {
    this.contentWindow = tagName === "IFRAME" ? { frame: true } : null;
  }

  get src(): string {
    const value = this.attributes.get("src");
    return value === undefined ? "" : new URL(value, PAGE).href;
  }

  getAttribute(name: string): string | null {
    return this.attributes.get(name) ?? null;
  }

  setAttribute(name: string, value: string): void {
    this.attributes.set(name, value);
  }

  get textContent(): string {
    return this.text + this.children.map((child) => child.textContent).join("");
  }

  set textContent(value: string) {
    this.children.splice(0);
    this.text = value;
  }

  get nextSibling(): FakeElement | null {
    const siblings = this.parentNode?.children ?? [];
    return siblings[siblings.indexOf(this) + 1] ?? null;
  }

  appendChild(child: FakeElement): FakeElement {
    return this.insertBefore(child, null);
  }

  insertBefore(child: FakeElement, before: FakeElement | null): FakeElement {
    child.parentNode = this;
    const index = before === null ? -1 : this.children.indexOf(before);
    if (index === -1) this.children.push(child);
    else this.children.splice(index, 0, child);
    return child;
  }

  descendants(): FakeElement[] {
    return this.children.flatMap((child) => [child, ...child.descendants()]);
  }
}

interface Posted {
  source: object | null;
  origin: string;
  data: unknown;
}

function page(origin = PAGE) {
  const html = new FakeElement("HTML");
  const head = html.appendChild(new FakeElement("HEAD"));
  const body = html.appendChild(new FakeElement("BODY"));
  const listeners: ((event: Posted) => void)[] = [];
  const fetched: { url: string; init: unknown }[] = [];
  const metas = new Map<string, { status: number; body: unknown }>();
  const document = {
    head,
    body,
    documentElement: html,
    createElement: (tag: string) => new FakeElement(tag.toUpperCase()),
    querySelectorAll: (selector: string) => {
      if (selector !== "script[data-embed]") throw new Error(`unexpected selector ${selector}`);
      return html
        .descendants()
        .filter((node) => node.tagName === "SCRIPT" && node.getAttribute("data-embed") !== null);
    },
  };
  const window = {
    location: { origin },
    addEventListener(type: string, listener: (event: Posted) => void) {
      if (type === "message") listeners.push(listener);
    },
  };
  const fetch = (url: string, init: unknown) => {
    fetched.push({ url, init });
    const entry = [...metas.entries()].find(([id]) => url === `${PUBLIC}/e/${id}/meta.json`);
    if (entry === undefined) return Promise.resolve(new Response("{}", { status: 404 }));
    return Promise.resolve(
      new Response(JSON.stringify(entry[1].body), {
        status: entry[1].status,
        headers: { "content-type": "application/json" },
      }),
    );
  };
  function snippet(id: string, parent: FakeElement = body, src = `${PUBLIC}/embed.js`) {
    const script = parent.appendChild(new FakeElement("SCRIPT"));
    script.setAttribute("src", src);
    script.setAttribute("data-embed", id);
    script.setAttribute("async", "");
    return script;
  }
  function run() {
    runInNewContext(embedLoaderScript(PUBLIC), { window, document, fetch, URL });
  }
  function post(message: Posted) {
    for (const listener of listeners) listener(message);
  }
  const frames = () => html.descendants().filter((node) => node.tagName === "IFRAME");
  const boxes = () =>
    html.descendants().filter((node) => node.getAttribute("data-delegate-embed") !== null);
  return { body, head, metas, fetched, snippet, run, post, frames, boxes, listeners };
}

async function settle(): Promise<void> {
  for (let round = 0; round < 5; round += 1) await new Promise((resolve) => setTimeout(resolve));
}

const STATIC_META: EmbedMeta = {
  kind: "static",
  src: `${PUBLIC}/e/${EMBED}/`,
  origins: [PAGE, "https://blog.example.com"],
};

describe("embed.js loader", () => {
  it("frames an active static embed on a listed origin, sandboxed and lazy", async () => {
    const dom = page();
    dom.metas.set(EMBED, { status: 200, body: STATIC_META });
    const script = dom.snippet(EMBED);
    dom.run();
    await settle();
    expect(dom.fetched.map((entry) => entry.url)).toEqual([`${PUBLIC}/e/${EMBED}/meta.json`]);
    expect(dom.fetched[0]?.init).toMatchObject({ credentials: "omit" });
    const frames = dom.frames();
    expect(frames).toHaveLength(1);
    const frame = frames[0];
    expect(frame?.getAttribute("sandbox")).toBe("allow-scripts");
    expect(frame?.getAttribute("src")).toBe(`${PUBLIC}/e/${EMBED}/`);
    expect(frame?.getAttribute("src")?.endsWith(`/e/${EMBED}/`)).toBe(true);
    expect(frame?.getAttribute("loading")).toBe("lazy");
    expect(frame?.getAttribute("title")).toBe("Embedded app made with Delegate");
    expect(frame?.getAttribute("title")).toBe(EMBED_COPY.frameTitle);
    expect(frame?.getAttribute("referrerpolicy")).toBe("no-referrer");
    expect(frame?.style.height).toBe(`${String(EMBED_DEFAULT_HEIGHT)}px`);
    expect(script.nextSibling?.getAttribute("data-delegate-embed")).toBe(EMBED);
  });

  it("never frames the content on an origin that is not listed", async () => {
    const dom = page("https://evil.example");
    dom.metas.set(EMBED, { status: 200, body: STATIC_META });
    dom.snippet(EMBED);
    dom.run();
    await settle();
    expect(dom.frames()).toHaveLength(0);
    const boxes = dom.boxes();
    expect(boxes).toHaveLength(1);
    expect(boxes[0]?.textContent).toBe("This embed is not allowed on this site");
    expect(boxes[0]?.textContent).toBe(EMBED_COPY.notAllowed);
  });

  it("treats a page with an opaque origin as not listed", async () => {
    const dom = page("null");
    dom.metas.set(EMBED, { status: 200, body: { ...STATIC_META, origins: [PAGE] } });
    dom.snippet(EMBED);
    dom.run();
    await settle();
    expect(dom.frames()).toHaveLength(0);
    expect(dom.boxes()[0]?.textContent).toBe(EMBED_COPY.notAllowed);
  });

  it("says the embed is not available when it is unknown, pending, revoked or unreachable", async () => {
    const dom = page();
    dom.metas.set(OTHER, { status: 200, body: { kind: "static", origins: "not a list" } });
    dom.snippet(EMBED);
    dom.snippet(OTHER);
    dom.run();
    await settle();
    expect(dom.frames()).toHaveLength(0);
    expect(dom.boxes().map((box) => box.textContent)).toEqual([
      EMBED_COPY.unavailable,
      EMBED_COPY.unavailable,
    ]);
    const offline = page();
    offline.snippet(EMBED);
    runInNewContext(embedLoaderScript(PUBLIC), {
      window: { location: { origin: PAGE }, addEventListener: () => undefined },
      document: {
        body: offline.body,
        head: offline.head,
        createElement: (tag: string) => new FakeElement(tag.toUpperCase()),
        querySelectorAll: () => offline.body.children.filter((node) => node.tagName === "SCRIPT"),
      },
      fetch: () => Promise.reject(new TypeError("Failed to fetch")),
      URL,
    });
    await settle();
    expect(offline.boxes()[0]?.textContent).toBe(EMBED_COPY.unavailable);
  });

  it("resizes only on a resize message from its own frame, clamped into bounds", async () => {
    const dom = page();
    dom.metas.set(EMBED, { status: 200, body: STATIC_META });
    dom.snippet(EMBED);
    dom.run();
    await settle();
    const frame = dom.frames()[0];
    if (frame === undefined) throw new Error("no frame");
    const own = (data: unknown) => {
      dom.post({ source: frame.contentWindow, origin: "null", data });
    };
    own({ type: "delegate-embed:resize", embedId: EMBED, height: 640 });
    expect(frame.style.height).toBe("640px");
    dom.post({
      source: { another: "window" },
      origin: "null",
      data: { type: "delegate-embed:resize", embedId: EMBED, height: 900 },
    });
    expect(frame.style.height).toBe("640px");
    own({ type: "delegate-embed:resize", embedId: EMBED, height: 5000 });
    expect(frame.style.height).toBe("4000px");
    own({ type: "delegate-embed:resize", embedId: EMBED, height: 12 });
    expect(frame.style.height).toBe("120px");
    dom.post({
      source: frame.contentWindow,
      origin: "https://evil.example",
      data: { type: "delegate-embed:resize", embedId: EMBED, height: 700 },
    });
    expect(frame.style.height).toBe("120px");
  });

  it("accepts exactly the messages the typed handshake accepts, after clamping the height", async () => {
    const dom = page();
    dom.metas.set(EMBED, { status: 200, body: STATIC_META });
    dom.snippet(EMBED);
    dom.run();
    await settle();
    const frame = dom.frames()[0];
    if (frame === undefined) throw new Error("no frame");
    const corpus: unknown[] = [
      { type: "delegate-embed:resize", embedId: EMBED, height: 640 },
      { type: "delegate-embed:resize", embedId: EMBED, height: 640.6 },
      { type: "delegate-embed:resize", embedId: EMBED, height: 5000 },
      { type: "delegate-embed:resize", embedId: EMBED, height: -3 },
      { type: "delegate-embed:resize", embedId: EMBED, height: "640" },
      { type: "delegate-embed:resize", embedId: EMBED, height: Number.NaN },
      { type: "delegate-embed:resize", embedId: EMBED, height: Number.POSITIVE_INFINITY },
      { type: "delegate-embed:resize", embedId: EMBED },
      { type: "delegate-embed:resize", embedId: EMBED, height: 700, extra: 1 },
      { type: "delegate-embed:resize", embedId: OTHER, height: 700 },
      { type: "delegate-embed:resize", embedId: "../x", height: 700 },
      { type: "delegate-embed:ready", embedId: EMBED },
      { type: "resize", embedId: EMBED, height: 700 },
      "delegate-embed:resize",
      null,
      [EMBED, 700],
    ];
    const heightOf = (element: FakeElement): string => element.style.height ?? "";
    let height = heightOf(frame);
    for (const data of corpus) {
      frame.style.height = height;
      dom.post({ source: frame.contentWindow, origin: "null", data });
      const record = data as { height?: unknown; embedId?: unknown; type?: unknown };
      const normalised =
        typeof data === "object" &&
        data !== null &&
        !Array.isArray(data) &&
        typeof record.height === "number" &&
        Number.isFinite(record.height)
          ? { ...data, height: clampEmbedHeight(record.height) }
          : data;
      const parsed = EmbedFrameMessageSchema.safeParse(normalised);
      const accepted =
        parsed.success &&
        parsed.data.type === "delegate-embed:resize" &&
        parsed.data.embedId === EMBED;
      const expected =
        accepted && parsed.data.type === "delegate-embed:resize"
          ? `${String(parsed.data.height)}px`
          : height;
      expect(frame.style.height, JSON.stringify(data)).toBe(expected);
      height = heightOf(frame);
    }
    expect(frame.style.height).toBe(`${String(EMBED_LIMITS.minHeight)}px`);
  });

  it("frames a deployment embed from the owner's address with the wider sandbox", async () => {
    const dom = page();
    dom.metas.set(EMBED, {
      status: 200,
      body: { kind: "deployment", src: "https://app.example.com/widget", origins: [PAGE] },
    });
    dom.snippet(EMBED);
    dom.run();
    await settle();
    const frame = dom.frames()[0];
    expect(frame?.getAttribute("src")).toBe("https://app.example.com/widget");
    expect(frame?.getAttribute("sandbox")).toBe(
      "allow-scripts allow-forms allow-same-origin allow-popups",
    );
    if (frame === undefined) throw new Error("no frame");
    dom.post({
      source: frame.contentWindow,
      origin: "https://app.example.com",
      data: { type: "delegate-embed:resize", embedId: EMBED, height: 820 },
    });
    expect(frame.style.height).toBe("820px");
    dom.post({
      source: frame.contentWindow,
      origin: "null",
      data: { type: "delegate-embed:resize", embedId: EMBED, height: 300 },
    });
    expect(frame.style.height).toBe("820px");
  });

  it("refuses a deployment address that is not https", async () => {
    const dom = page();
    dom.metas.set(EMBED, {
      status: 200,
      body: { kind: "deployment", src: "javascript:alert(1)", origins: [PAGE] },
    });
    dom.snippet(EMBED);
    dom.run();
    await settle();
    expect(dom.frames()).toHaveLength(0);
    expect(dom.boxes()[0]?.textContent).toBe(EMBED_COPY.unavailable);
  });

  it("mounts each snippet once, skips other scripts and malformed ids, and lands outside head", async () => {
    const dom = page();
    dom.metas.set(EMBED, { status: 200, body: STATIC_META });
    dom.metas.set(OTHER, { status: 200, body: { ...STATIC_META, src: `${PUBLIC}/e/${OTHER}/` } });
    dom.snippet(EMBED, dom.head);
    dom.snippet(OTHER);
    dom.snippet("../../admin");
    dom.snippet(EMBED, dom.body, "https://other-vendor.example/embed.js");
    dom.run();
    dom.run();
    await settle();
    expect(dom.fetched.map((entry) => entry.url)).toEqual([
      `${PUBLIC}/e/${EMBED}/meta.json`,
      `${PUBLIC}/e/${OTHER}/meta.json`,
    ]);
    expect(dom.frames().map((frame) => frame.getAttribute("src"))).toEqual([
      `${PUBLIC}/e/${OTHER}/`,
      `${PUBLIC}/e/${EMBED}/`,
    ]);
    expect(dom.head.descendants().some((node) => node.tagName === "DIV")).toBe(false);
  });

  it("is built from constants with no eval and no innerHTML", () => {
    const source = embedLoaderScript(PUBLIC);
    expect(source).not.toMatch(/\beval\(|new Function|setTimeout\(\s*["'`]|innerHTML|outerHTML/);
    expect(source).not.toMatch(/insertAdjacentHTML|document\.write/);
    expect(source).toContain(JSON.stringify(PUBLIC));
    expect(() => embedLoaderScript('https://x.example";alert(1);"')).toThrow();
    expect(() => embedLoaderScript("https://x.example/path")).toThrow();
  });
});

describe("GET /embed.js", () => {
  it("serves the loader as cross-origin JavaScript with a five minute cache", async () => {
    const response = handleEmbedLoader(new Request(`${PUBLIC}/embed.js`));
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("text/javascript; charset=utf-8");
    expect(response.headers.get("cross-origin-resource-policy")).toBe("cross-origin");
    expect(response.headers.get("cache-control")).toBe("public, max-age=300");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(await response.text()).toBe(embedLoaderScript(PUBLIC));
  });

  it("refuses to build a loader for a host header that is not a plain origin", () => {
    const response = handleEmbedLoader(
      new Request(`${PUBLIC}/embed.js`, { headers: { "x-forwarded-host": 'x"y' } }),
    );
    expect(response.status).toBe(400);
  });
});
