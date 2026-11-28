import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";

import { EMBED_LIMITS, EmbedFrameMessageSchema } from "@delegate/studio";
import { describe, expect, it } from "vitest";

import { embedIdFromPath, postEmbedHeight, watchEmbedHeight } from "./embed-resize";
import { KIT_JS } from "./kit-js.generated";

interface Box {
  top: number;
  bottom: number;
}

class FakeElement {
  readonly fake = true;
}

interface Posted {
  data: unknown;
  target: string;
}

function harness(options: { pathname: string; origin?: string; framed?: boolean }) {
  const posted: Posted[] = [];
  const frames: (() => void)[] = [];
  const observers: { callback: () => void; targets: unknown[] }[] = [];
  const listeners = new Map<string, (() => void)[]>();
  const child: { box: Box } = { box: { top: 0, bottom: 300 } };
  const childElement = { getBoundingClientRect: () => child.box };
  const body = {
    children: [childElement],
    getBoundingClientRect: () => ({ top: 0, bottom: Math.max(800, child.box.bottom) }),
  };
  const parent = {
    postMessage: (data: unknown, target: string) => {
      posted.push({ data: JSON.parse(JSON.stringify(data)) as unknown, target });
    },
  };
  class FakeResizeObserver {
    readonly targets: unknown[] = [];
    constructor(callback: () => void) {
      observers.push({ callback, targets: this.targets });
    }
    observe(target: unknown) {
      this.targets.push(target);
    }
  }
  const win: Record<string, unknown> = {
    origin: options.origin ?? "null",
    location: { pathname: options.pathname, href: "" },
    document: { body },
    requestAnimationFrame: (run: () => void) => {
      frames.push(run);
      return frames.length;
    },
    setTimeout: (run: () => void) => {
      frames.push(run);
      return frames.length;
    },
    addEventListener: (type: string, listener: () => void) => {
      listeners.set(type, [...(listeners.get(type) ?? []), listener]);
    },
    ResizeObserver: FakeResizeObserver,
  };
  win.parent = options.framed === false ? win : parent;
  return {
    win,
    posted,
    child,
    body,
    childElement,
    observers,
    nextFrame() {
      for (const run of frames.splice(0)) run();
    },
    resize() {
      for (const observer of observers) observer.callback();
    },
    fire(type: string) {
      for (const listener of listeners.get(type) ?? []) listener();
    },
  };
}

const asWindow = (win: Record<string, unknown>) => win as unknown as Window & typeof globalThis;

describe("postEmbedHeight", () => {
  it("posts only the type, the embed id and the content height to the parent, target *", () => {
    const page = harness({ pathname: "/e/abc/index.html" });
    page.child.box = { top: 0, bottom: 640.2 };
    postEmbedHeight(asWindow(page.win), "abc");
    expect(page.posted).toEqual([
      { data: { type: "delegate-embed:resize", embedId: "abc", height: 641 }, target: "*" },
    ]);
    for (const message of page.posted)
      expect(EmbedFrameMessageSchema.safeParse(message.data).success).toBe(true);
  });

  it("clamps the height into the frame bounds the loader accepts", () => {
    const page = harness({ pathname: "/e/abc/" });
    page.child.box = { top: 0, bottom: 9000 };
    postEmbedHeight(asWindow(page.win), "abc");
    page.child.box = { top: 0, bottom: 4 };
    postEmbedHeight(asWindow(page.win), "abc");
    expect(page.posted.map((entry) => (entry.data as { height: number }).height)).toEqual([
      EMBED_LIMITS.maxHeight,
      EMBED_LIMITS.minHeight,
    ]);
  });
});

describe("watchEmbedHeight", () => {
  it("on /e/<id>/ posts on start, on load and when the body changes size, once per frame", () => {
    const page = harness({ pathname: "/e/abc/index.html" });
    watchEmbedHeight(asWindow(page.win));
    expect(page.observers[0]?.targets).toEqual([page.body, page.childElement]);
    page.nextFrame();
    page.child.box = { top: 0, bottom: 900 };
    page.resize();
    page.resize();
    page.fire("load");
    page.nextFrame();
    expect(page.posted.map((entry) => entry.data)).toEqual([
      { type: "delegate-embed:resize", embedId: "abc", height: 300 },
      { type: "delegate-embed:resize", embedId: "abc", height: 900 },
    ]);
  });

  it("posts nothing outside /e/ paths, at the top level or from a page with a real origin", () => {
    for (const page of [
      harness({ pathname: "/api/studio/preview/11111111-1111-4111-8111-111111111111/" }),
      harness({ pathname: "/p/some-slug" }),
      harness({ pathname: "/e/abc" }),
      harness({ pathname: "/e/../x/" }),
      harness({ pathname: "/e/abc/", framed: false }),
      harness({ pathname: "/e/abc/", origin: "https://owner.example" }),
    ]) {
      watchEmbedHeight(asWindow(page.win));
      page.resize();
      page.fire("load");
      page.nextFrame();
      expect(page.posted).toEqual([]);
    }
  });

  it("reads the embed id from the path only", () => {
    expect(embedIdFromPath("/e/abc/index.html")).toBe("abc");
    expect(embedIdFromPath("/e/33333333-3333-4333-8333-333333333333/about/index.html")).toBe(
      "33333333-3333-4333-8333-333333333333",
    );
    expect(embedIdFromPath("/x/e/abc/")).toBeNull();
    expect(embedIdFromPath(undefined)).toBeNull();
  });

  it("keeps its constants equal to the Studio contract", () => {
    const source = readFileSync(
      fileURLToPath(new URL("./embed-resize.ts", import.meta.url)),
      "utf8",
    );
    expect(source).toContain(`EMBED_MIN_HEIGHT = ${String(EMBED_LIMITS.minHeight)};`);
    expect(source).toContain(`EMBED_MAX_HEIGHT = ${String(EMBED_LIMITS.maxHeight)};`);
    expect(source).toContain('EMBED_RESIZE_TYPE = "delegate-embed:resize";');
  });
});

describe("the kit runtime when embedded", () => {
  function bootKit(pathname: string) {
    const page = harness({ pathname });
    const documentElement = {
      classList: { add: () => undefined, toggle: () => undefined },
      getAttribute: () => null,
      scrollWidth: 1024,
      lang: "en",
    };
    const none: unknown[] = [];
    const empty = { forEach: () => undefined, [Symbol.iterator]: () => none[Symbol.iterator]() };
    const document = {
      documentElement,
      body: page.body,
      title: "Test",
      querySelector: () => null,
      querySelectorAll: () => empty,
      getElementById: () => null,
      addEventListener: () => undefined,
    };
    Object.assign(page.win, {
      document,
      innerWidth: 1024,
      clearTimeout: () => undefined,
      matchMedia: () => ({ matches: false }),
    });
    runInNewContext(KIT_JS, {
      window: page.win,
      document,
      performance: { now: () => 0 },
      Element: FakeElement,
      HTMLElement: FakeElement,
      HTMLInputElement: FakeElement,
      HTMLSelectElement: FakeElement,
      HTMLTextAreaElement: FakeElement,
      navigator: {},
      fetch: () => Promise.reject(new Error("no network")),
    });
    return page;
  }

  it("reports its height to the embedding page on /e/<id>/", () => {
    const page = bootKit("/e/abc/index.html");
    page.nextFrame();
    const resizes = page.posted.filter(
      (entry) => (entry.data as { type?: string }).type === "delegate-embed:resize",
    );
    expect(resizes).toEqual([
      { data: { type: "delegate-embed:resize", embedId: "abc", height: 300 }, target: "*" },
    ]);
  });

  it("posts no resize message in the private preview", () => {
    const page = bootKit("/api/studio/preview/11111111-1111-4111-8111-111111111111/");
    page.nextFrame();
    expect(
      page.posted.filter(
        (entry) => (entry.data as { type?: string }).type === "delegate-embed:resize",
      ),
    ).toEqual([]);
  });
});
