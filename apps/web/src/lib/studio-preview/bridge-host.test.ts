import {
  AI_GATEWAY_PATH,
  BRIDGE_STORAGE_KEYS_MAX,
  HostMessageSchema,
  type HostMessage,
} from "@delegate/studio";
import { describe, expect, it, vi } from "vitest";

import {
  BRIDGE_AI_IN_FLIGHT_MAX,
  createBridgeHost,
  type BridgeCallbacks,
  type BridgeScope,
  type BridgeStorage,
} from "./bridge-host";

const PROJECT = "11111111-1111-4111-8111-111111111111";
const TOKEN = `v1.${"a".repeat(40)}.${"b".repeat(43)}`;
const SLUG = "AbCdEfGhIjKlMnOpQrStUv";
const OUTPUT = "c".repeat(64);

function memoryStorage(seed: Record<string, string> = {}): BridgeStorage & {
  items: Map<string, string>;
} {
  const items = new Map(Object.entries(seed));
  return {
    items,
    get length() {
      return items.size;
    },
    key: (index) => [...items.keys()][index] ?? null,
    getItem: (key) => items.get(key) ?? null,
    setItem: (key, value) => {
      items.set(key, value);
    },
  };
}

function setup(
  options: {
    scope?: BridgeScope;
    storage?: BridgeStorage | null;
    fetch?: typeof fetch;
    callbacks?: BridgeCallbacks;
  } = {},
) {
  const frame = { name: "frame" };
  const posted: HostMessage[] = [];
  const storage = options.storage === undefined ? memoryStorage() : options.storage;
  const fetcher =
    options.fetch ??
    vi.fn(() =>
      Promise.resolve(
        Response.json({
          ok: true,
          featureId: "summary",
          output: { kind: "summarise", text: "Short." },
          servedBy: { provider: "scripted", model: "scripted" },
          remainingToday: 9,
        }),
      ),
    );
  const host = createBridgeHost({
    scope: options.scope ?? { mode: "preview", projectId: PROJECT, token: TOKEN },
    storage: () => storage,
    fetch: fetcher,
    post: (message) => {
      expect(HostMessageSchema.safeParse(message).success).toBe(true);
      posted.push(message);
    },
    callbacks: options.callbacks ?? {},
  });
  const send = (data: unknown, overrides: { source?: unknown; origin?: string } = {}) =>
    host.receive(
      {
        source: "source" in overrides ? overrides.source : frame,
        origin: overrides.origin ?? "null",
        data: { channel: "delegate-studio", v: 1, ...(data as object) },
      },
      frame,
    );
  return { host, frame, posted, storage, fetcher, send };
}

describe("bridge host: who may talk", () => {
  it("drops messages from another window, a real origin, an unknown type or a loose shape", () => {
    const onSelected = vi.fn();
    const { send, posted, host } = setup({ callbacks: { onSelected } });
    const selected = { type: "selected", pageId: "home", blockId: "hero" };
    expect(send(selected, { source: {} })).toEqual({
      accepted: false,
      guard: "bridge:source-or-schema",
    });
    expect(send(selected, { source: null })).toMatchObject({ accepted: false });
    expect(send(selected, { origin: "http://localhost:3000" })).toMatchObject({
      accepted: false,
    });
    expect(send({ type: "eval", code: "alert(1)" })).toMatchObject({ accepted: false });
    expect(send({ ...selected, extra: true })).toMatchObject({ accepted: false });
    expect(
      host.receive({ source: null, origin: "null", data: { ...selected } }, null),
    ).toMatchObject({ accepted: false });
    expect(onSelected).not.toHaveBeenCalled();
    expect(posted).toEqual([]);
    expect(send(selected)).toMatchObject({ accepted: true, action: "forwarded" });
    expect(onSelected).toHaveBeenCalledWith({ pageId: "home", blockId: "hero" });
  });

  it("forwards selection, navigation, errors, probes and form notices to callbacks", () => {
    const callbacks = {
      onReady: vi.fn(),
      onNavigated: vi.fn(),
      onError: vi.fn(),
      onProbe: vi.fn(),
      onFormSubmitted: vi.fn(),
    };
    const { send } = setup({ callbacks });
    send({ type: "ready", outputHash: OUTPUT, path: "/" });
    send({ type: "navigated", path: "/pricing" });
    send({ type: "error", message: "boom", line: 3 });
    send({
      type: "probe",
      probe: {
        outputHash: OUTPUT,
        width: 390,
        consoleErrors: 0,
        overflowing: false,
        readyMs: 120,
        interactions: [],
      },
    });
    send({ type: "form.submitted", blockId: "contact", fields: ["name"] });
    expect(callbacks.onReady).toHaveBeenCalledWith({ outputHash: OUTPUT, path: "/" });
    expect(callbacks.onNavigated).toHaveBeenCalledWith("/pricing");
    expect(callbacks.onError).toHaveBeenCalledWith({ message: "boom", line: 3 });
    expect(callbacks.onProbe).toHaveBeenCalledTimes(1);
    expect(callbacks.onFormSubmitted).toHaveBeenCalledWith({
      blockId: "contact",
      fields: ["name"],
    });
  });
});

describe("bridge host: storage", () => {
  it("keeps a project's values under its own namespace of the Studio page's storage", () => {
    const { send, posted, storage } = setup();
    send({ type: "storage.set", requestId: "req001", key: "todo.items", value: "[1,2]" });
    send({ type: "storage.get", requestId: "req002", key: "todo.items" });
    send({ type: "storage.get", requestId: "req003", key: "absent" });
    expect([...(storage as ReturnType<typeof memoryStorage>).items.keys()]).toEqual([
      `studio:p:${PROJECT}:todo.items`,
    ]);
    expect(posted).toEqual([
      {
        channel: "delegate-studio",
        v: 1,
        type: "storage.result",
        requestId: "req001",
        ok: true,
        value: null,
      },
      {
        channel: "delegate-studio",
        v: 1,
        type: "storage.result",
        requestId: "req002",
        ok: true,
        value: "[1,2]",
      },
      {
        channel: "delegate-studio",
        v: 1,
        type: "storage.result",
        requestId: "req003",
        ok: true,
        value: null,
      },
    ]);
  });

  it("gives a shared page its slug's namespace, which cannot see a project's keys", () => {
    const storage = memoryStorage({ [`studio:p:${PROJECT}:secret`]: "private" });
    const { send, posted } = setup({ scope: { mode: "hosted", slug: SLUG }, storage });
    send({ type: "storage.get", requestId: "req001", key: "secret" });
    send({ type: "storage.set", requestId: "req002", key: "seen", value: "1" });
    expect(posted[0]).toMatchObject({ ok: true, value: null });
    expect(storage.items.get(`studio:s:${SLUG}:seen`)).toBe("1");
  });

  it(`refuses a ${String(BRIDGE_STORAGE_KEYS_MAX + 1)}rd key but lets existing keys change`, () => {
    const seed = Object.fromEntries(
      Array.from({ length: BRIDGE_STORAGE_KEYS_MAX }, (_, index) => [
        `studio:p:${PROJECT}:k${String(index)}`,
        "x",
      ]),
    );
    const storage = memoryStorage({ ...seed, "studio:p:other:k": "x", theme: "dark" });
    const { send, posted } = setup({ storage });
    expect(send({ type: "storage.set", requestId: "req001", key: "one.more", value: "x" })).toEqual(
      {
        accepted: true,
        type: "storage.set",
        action: "refused",
        guard: "bridge:storage-keys",
      },
    );
    expect(send({ type: "storage.set", requestId: "req002", key: "k3", value: "y" })).toMatchObject(
      {
        action: "replied",
      },
    );
    expect(posted.map((message) => ("ok" in message ? message.ok : null))).toEqual([false, true]);
    expect(storage.items.has(`studio:p:${PROJECT}:one.more`)).toBe(false);
  });

  it("refuses a value over 64 KB, counted in bytes", () => {
    const { send, posted, storage } = setup();
    const wide = "é".repeat(40_000);
    expect(
      send({ type: "storage.set", requestId: "req001", key: "big", value: wide }),
    ).toMatchObject({
      action: "refused",
      guard: "bridge:storage-size",
    });
    expect(
      send({ type: "storage.set", requestId: "req002", key: "big", value: "x".repeat(70_000) }),
    ).toMatchObject({ accepted: false });
    expect(posted).toEqual([
      {
        channel: "delegate-studio",
        v: 1,
        type: "storage.result",
        requestId: "req001",
        ok: false,
        value: null,
      },
    ]);
    expect((storage as ReturnType<typeof memoryStorage>).items.size).toBe(0);
  });

  it("answers not-ok when the browser blocks storage or it is full", () => {
    const blocked = setup({ storage: null });
    expect(blocked.send({ type: "storage.get", requestId: "req001", key: "a" })).toMatchObject({
      guard: "bridge:storage-unavailable",
    });
    const full = memoryStorage();
    full.setItem = () => {
      throw new DOMException("full", "QuotaExceededError");
    };
    const quota = setup({ storage: full });
    expect(
      quota.send({ type: "storage.set", requestId: "req001", key: "a", value: "b" }),
    ).toMatchObject({ guard: "bridge:storage-quota" });
    expect(blocked.posted[0]).toMatchObject({ ok: false });
    expect(quota.posted[0]).toMatchObject({ ok: false });
  });
});

describe("bridge host: AI requests", () => {
  it("relays to the gateway same-origin with the preview token and posts the parsed answer", async () => {
    const { send, posted, fetcher, host } = setup();
    send({ type: "ai.request", requestId: "req001", featureId: "summary", input: "Hello" });
    await host.pending();
    expect(fetcher).toHaveBeenCalledTimes(1);
    const [url, init] = vi.mocked(fetcher).mock.calls[0] ?? [];
    expect(url).toBe(AI_GATEWAY_PATH);
    expect(init).toMatchObject({
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
    });
    expect(JSON.parse(init?.body as string)).toEqual({
      credential: { via: "preview", token: TOKEN },
      featureId: "summary",
      input: "Hello",
    });
    expect(posted).toHaveLength(1);
    expect(posted[0]).toMatchObject({
      type: "ai.result",
      requestId: "req001",
      response: { ok: true },
    });
    expect(JSON.stringify(posted)).not.toContain(TOKEN);
  });

  it("relays with the slug on a shared page", async () => {
    const { send, fetcher, host } = setup({ scope: { mode: "hosted", slug: SLUG } });
    send({ type: "ai.request", requestId: "req001", featureId: "assistant", input: "Hi" });
    await host.pending();
    const init = vi.mocked(fetcher).mock.calls[0]?.[1];
    expect(JSON.parse(init?.body as string)).toMatchObject({
      credential: { via: "publication", slug: SLUG },
    });
  });

  it("turns an unreadable or failed gateway answer into a typed failure", async () => {
    const bad = setup({
      fetch: () => Promise.resolve(Response.json({ ok: true, injected: "<b>" })),
    });
    bad.send({ type: "ai.request", requestId: "req001", featureId: "summary", input: "x" });
    await bad.host.pending();
    expect(bad.posted[0]).toMatchObject({
      response: { ok: false, error: { code: "output_invalid" } },
    });
    const down = setup({ fetch: () => Promise.reject(new Error("offline")) });
    down.send({ type: "ai.request", requestId: "req001", featureId: "summary", input: "x" });
    await down.host.pending();
    expect(down.posted[0]).toMatchObject({ response: { ok: false } });
  });

  it(`keeps at most ${String(BRIDGE_AI_IN_FLIGHT_MAX)} requests in flight`, async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const fetcher = vi.fn(async () => {
      await gate;
      return Response.json({ ok: false, error: { code: "at_capacity", message: "Busy" } });
    });
    const { send, posted, host } = setup({ fetch: fetcher });
    for (const id of ["req001", "req002", "req003"])
      send({ type: "ai.request", requestId: id, featureId: "summary", input: "x" });
    expect(fetcher).toHaveBeenCalledTimes(BRIDGE_AI_IN_FLIGHT_MAX);
    expect(posted[0]).toMatchObject({ requestId: "req003", response: { ok: false } });
    release();
    await host.pending();
    expect(posted).toHaveLength(3);
  });
});

describe("bridge host: links", () => {
  it("asks before leaving for https, mail or phone, and refuses every other scheme", () => {
    const onLinkOpen = vi.fn();
    const { send } = setup({ callbacks: { onLinkOpen } });
    for (const href of [
      "javascript:alert(document.cookie)",
      " JavaScript:alert(1)",
      "data:text/html,<script>alert(1)</script>",
      "http://example.com",
      "https://user:pass@example.com",
      "https://127.0.0.1/admin",
      "https://localhost/",
      "vbscript:msgbox(1)",
    ])
      expect(send({ type: "link.open", href })).toMatchObject({
        action: "refused",
        guard: "bridge:link-scheme",
      });
    expect(send({ type: "link.open", href: "page:pricing" })).toMatchObject({
      guard: "bridge:link-internal",
    });
    expect(onLinkOpen).not.toHaveBeenCalled();
    send({ type: "link.open", href: "https://example.com/book?x=1" });
    send({ type: "link.open", href: "mailto:hello@example.com" });
    expect(onLinkOpen).toHaveBeenNthCalledWith(1, {
      kind: "external",
      href: "https://example.com/book?x=1",
      host: "example.com",
    });
    expect(onLinkOpen).toHaveBeenNthCalledWith(2, {
      kind: "mailto",
      href: "mailto:hello@example.com",
    });
  });
});
