import { runInNewContext } from "node:vm";

import { FrameMessageSchema, STUDIO_COPY } from "@delegate/studio";
import { describe, expect, it } from "vitest";

import { KIT_COPY } from "./copy";
import { KIT_JS } from "./kit-js.generated";

type Handler = (event: unknown) => void;

class FakeElement {
  readonly fake = true;
}

interface Harness {
  posted: unknown[];
  send(data: unknown, source?: unknown): void;
  flush(ms: number): Promise<void>;
  fire(type: string, event: unknown): void;
  classes: Set<string>;
}

function boot(options: { framed: boolean; origin: string }): Harness {
  const posted: unknown[] = [];
  const handlers = new Map<string, Handler[]>();
  const timers: { at: number; run: () => void }[] = [];
  let now = 0;
  const classes = new Set<string>();
  const parent = {
    postMessage: (data: unknown, target: string) => {
      expect(target).toBe("*");
      posted.push(JSON.parse(JSON.stringify(data)));
    },
  };
  const attributes: Record<string, string> = {
    "data-page-id": "home",
    "data-page-path": "/",
    "data-root": "",
    "data-project": "11111111-1111-4111-8111-111111111111",
  };
  const documentElement = {
    classList: {
      add: (name: string) => classes.add(name),
      toggle: (name: string, on: boolean) => (on ? classes.add(name) : classes.delete(name)),
    },
    getAttribute: (name: string) => attributes[name] ?? null,
    scrollWidth: 1024,
    lang: "en",
  };
  const none: unknown[] = [];
  const empty = { forEach: () => undefined, [Symbol.iterator]: () => none[Symbol.iterator]() };
  const document = {
    documentElement,
    title: "Test",
    querySelector: () => null,
    querySelectorAll: () => empty,
    getElementById: () => null,
    addEventListener: () => undefined,
  };
  const window: Record<string, unknown> = {
    origin: options.origin,
    innerWidth: 1024,
    addEventListener: (type: string, handler: Handler) =>
      handlers.set(type, [...(handlers.get(type) ?? []), handler]),
    setTimeout: (run: () => void, ms: number) => {
      timers.push({ at: now + ms, run });
      return timers.length;
    },
    clearTimeout: () => undefined,
    matchMedia: () => ({ matches: false }),
    location: { href: "" },
  };
  window.parent = options.framed ? parent : window;
  runInNewContext(KIT_JS, {
    window,
    document,
    performance: { now: () => now },
    Element: FakeElement,
    HTMLElement: FakeElement,
    HTMLInputElement: FakeElement,
    HTMLSelectElement: FakeElement,
    HTMLTextAreaElement: FakeElement,
    navigator: {},
    fetch: () => Promise.reject(new Error("no network")),
  });
  return {
    posted,
    classes,
    send(data, source = parent) {
      for (const handler of handlers.get("message") ?? [])
        handler({ data, source, origin: "https://delegate.example" });
    },
    fire(type, event) {
      for (const handler of handlers.get(type) ?? []) handler(event);
    },
    async flush(ms) {
      now += ms;
      for (const timer of timers.splice(0).sort((a, b) => a.at - b.at)) {
        if (timer.at <= now) timer.run();
        else timers.push(timer);
      }
      await new Promise((resolve) => setTimeout(resolve, 0));
    },
  };
}

const HASH = "b".repeat(64);
const init = {
  channel: "delegate-studio",
  v: 1,
  type: "init",
  mode: "preview",
  selectable: true,
  outputHash: HASH,
};

describe("the kit runtime's side of the bridge", () => {
  it("announces itself in an opaque frame and sends only messages the host schema accepts", async () => {
    const frame = boot({ framed: true, origin: "null" });
    expect(frame.classes.has("k-js")).toBe(true);
    expect(frame.posted).toEqual([
      { channel: "delegate-studio", v: 1, type: "navigated", path: "/" },
    ]);
    frame.send(init);
    await frame.flush(500);
    const types = frame.posted.map((message) => (message as { type: string }).type);
    expect(types).toEqual(["navigated", "ready", "probe"]);
    for (const message of frame.posted)
      expect(FrameMessageSchema.safeParse(message).success, JSON.stringify(message)).toBe(true);
    expect(frame.posted[2]).toMatchObject({
      probe: { outputHash: HASH, consoleErrors: 0, overflowing: false },
    });
  });

  it("ignores messages that do not come from its parent window or do not match the channel", async () => {
    const frame = boot({ framed: true, origin: "null" });
    frame.send(init, { postMessage: () => undefined });
    frame.send({ ...init, channel: "other" });
    frame.send({ ...init, v: 2 });
    frame.send({ ...init, mode: "export" });
    frame.send("init");
    await frame.flush(100);
    expect(frame.posted).toHaveLength(1);
    frame.send({ channel: "delegate-studio", v: 1, type: "select.mode", enabled: true });
    expect(frame.classes.has("k-select-mode")).toBe(false);
  });

  it("accepts one handshake only, so a later message cannot switch the mode", async () => {
    const frame = boot({ framed: true, origin: "null" });
    frame.send(init);
    frame.send({ ...init, mode: "hosted", outputHash: "c".repeat(64) });
    await frame.flush(500);
    const ready = frame.posted.filter((message) => (message as { type: string }).type === "ready");
    expect(ready).toEqual([
      { channel: "delegate-studio", v: 1, type: "ready", outputHash: HASH, path: "/" },
    ]);
    frame.send({ channel: "delegate-studio", v: 1, type: "select.mode", enabled: true });
    expect(frame.classes.has("k-select-mode")).toBe(true);
  });

  it("never posts anything from an exported site, even when another site frames it", async () => {
    const exported = boot({ framed: true, origin: "https://owner.example" });
    exported.send(init);
    await exported.flush(2_000);
    expect(exported.posted).toEqual([]);
    const top = boot({ framed: false, origin: "https://owner.example" });
    await top.flush(2_000);
    expect(top.posted).toEqual([]);
  });

  it("holds errors raised before the handshake and reports them, typed, once the preview answers", async () => {
    const frame = boot({ framed: true, origin: "null" });
    frame.fire("unhandledrejection", { reason: new Error("The booking list could not load") });
    expect(frame.posted.some((message) => (message as { type: string }).type === "error")).toBe(
      false,
    );
    frame.send(init);
    frame.fire("unhandledrejection", { reason: "timeout" });
    await frame.flush(500);
    const errors = frame.posted.filter((message) => (message as { type: string }).type === "error");
    expect(errors).toEqual([
      {
        channel: "delegate-studio",
        v: 1,
        type: "error",
        kind: "rejection",
        message: "The booking list could not load",
      },
      { channel: "delegate-studio", v: 1, type: "error", kind: "rejection", message: "timeout" },
    ]);
    for (const message of errors)
      expect(FrameMessageSchema.safeParse(message).success, JSON.stringify(message)).toBe(true);
    const probe = frame.posted.find((message) => (message as { type: string }).type === "probe");
    expect(probe).toMatchObject({ probe: { consoleErrors: 2 } });
  });

  it("reports nothing from an exported site", async () => {
    const exported = boot({ framed: true, origin: "https://owner.example" });
    exported.fire("unhandledrejection", { reason: new Error("boom") });
    exported.send(init);
    await exported.flush(2_000);
    expect(exported.posted).toEqual([]);
  });

  it("says nothing was sent with the exact wording of the Studio contract", () => {
    expect(KIT_COPY.previewForm).toBe(STUDIO_COPY.previewForm);
    expect(KIT_COPY.hostedForm).toBe(STUDIO_COPY.hostedForm);
    expect(KIT_COPY.sample).toBe(STUDIO_COPY.sample.badge);
  });
});
