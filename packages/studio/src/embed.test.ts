import { describe, expect, it } from "vitest";

import {
  clampEmbedHeight,
  CreateEmbedRequestSchema,
  EMBED_COPY,
  EMBED_LIMITS,
  embedBasePath,
  EmbedFrameMessageSchema,
  EmbedMetaSchema,
  EmbedOriginListSchema,
  EmbedOriginSchema,
  EmbedSchema,
  UpdateEmbedOriginsRequestSchema,
} from "./embed";
import { emptyStudioState, foldStudioEvent, StudioEventOrderError } from "./events";
import { STUDIO_EVENT_TYPES } from "./ids";
import { embedOutputHash, sha256Hex } from "./node";
import { createFakeEmbedScanner, createMemoryEmbedStore } from "./testing";

const EMBED = "33333333-3333-4333-8333-333333333333";
const PROJECT = "11111111-1111-4111-8111-111111111111";
const WORKSPACE = "00000000-0000-4000-8000-000000000001";
const VERSION = "44444444-4444-4444-8444-444444444444";
const OTHER_VERSION = "44444444-4444-4444-8444-444444444445";
const AT = "2026-11-28T10:00:00.000Z";

function row(overrides: Record<string, unknown> = {}) {
  return {
    id: EMBED,
    projectId: PROJECT,
    workspaceId: WORKSPACE,
    kind: "static",
    versionId: VERSION,
    deploymentUrl: null,
    origins: ["https://example.com"],
    status: "pending",
    outputHash: null,
    createdBy: "visitor",
    createdAt: AT,
    updatedAt: AT,
    ...overrides,
  };
}

function file(path: string, content: string, mediaType = "text/html; charset=utf-8") {
  const bytes = new TextEncoder().encode(content);
  return { path, mediaType, bytes, sha256: sha256Hex(bytes) };
}

describe("EmbedOriginSchema", () => {
  it("normalises upper case and a trailing slash", () => {
    expect(EmbedOriginSchema.parse("https://Example.com/")).toBe("https://example.com");
    expect(EmbedOriginSchema.parse(" https://shop.example.co.uk:8443 ")).toBe(
      "https://shop.example.co.uk:8443",
    );
  });

  it.each([
    ["http://example.com", "https"],
    ["https://*.example.com", "wildcard"],
    ["https://example.com/path", "path"],
    ["https://example.com/?q=1", "path"],
    ["https://example.com/#top", "path"],
    ["https://user@example.com", "user"],
    ["javascript:alert(1)", "https"],
    ["https://exa mple.com", "origin"],
    ["https://example.com:99999", "origin"],
    ["https://example.com; script-src 'self'", "origin"],
    ["", "origin"],
  ])("refuses %s", (value, word) => {
    const parsed = EmbedOriginSchema.safeParse(value);
    expect(parsed.success).toBe(false);
    expect(parsed.error?.issues[0]?.message.toLowerCase()).toContain(word);
  });

  it("names the refused origin's field in a list", () => {
    const parsed = EmbedOriginListSchema.safeParse(["https://a.com", "http://b.com"]);
    expect(parsed.success).toBe(false);
    expect(parsed.error?.issues[0]?.path).toEqual([1]);
  });

  it("refuses an empty list, more than 10 origins and a repeated origin", () => {
    const eleven = Array.from({ length: 11 }, (_, index) => `https://site${String(index)}.com`);
    expect(EmbedOriginListSchema.safeParse([]).success).toBe(false);
    expect(EmbedOriginListSchema.safeParse(eleven).success).toBe(false);
    expect(EmbedOriginListSchema.safeParse(eleven.slice(0, 10)).success).toBe(true);
    expect(EmbedOriginListSchema.safeParse(["https://a.com", "https://A.com/"]).success).toBe(
      false,
    );
  });
});

describe("EmbedSchema", () => {
  it("accepts a pending static embed and an active deployment embed", () => {
    expect(EmbedSchema.parse(row()).origins).toEqual(["https://example.com"]);
    expect(
      EmbedSchema.safeParse(
        row({
          kind: "deployment",
          versionId: null,
          deploymentUrl: "https://app.example.com",
          status: "active",
        }),
      ).success,
    ).toBe(true);
  });

  it("refuses 11 origins", () => {
    const origins = Array.from({ length: 11 }, (_, index) => `https://site${String(index)}.com`);
    expect(EmbedSchema.safeParse(row({ origins })).success).toBe(false);
  });

  it("refuses a static embed without a version and a deployment embed without a URL", () => {
    expect(EmbedSchema.safeParse(row({ versionId: null })).success).toBe(false);
    expect(
      EmbedSchema.safeParse(row({ kind: "deployment", versionId: null, deploymentUrl: null }))
        .success,
    ).toBe(false);
    expect(
      EmbedSchema.safeParse(row({ kind: "deployment", deploymentUrl: "https://app.example.com" }))
        .success,
    ).toBe(false);
    expect(
      EmbedSchema.safeParse(
        row({ kind: "deployment", versionId: null, deploymentUrl: "http://app.example.com" }),
      ).success,
    ).toBe(false);
  });

  it("refuses an active static embed without the hash of its bytes", () => {
    expect(EmbedSchema.safeParse(row({ status: "active" })).success).toBe(false);
    expect(
      EmbedSchema.safeParse(row({ status: "active", outputHash: "a".repeat(64) })).success,
    ).toBe(true);
  });

  it("refuses unknown fields", () => {
    expect(EmbedSchema.safeParse(row({ html: "<p>hi</p>" })).success).toBe(false);
  });
});

describe("embed requests", () => {
  it("parse a static and a deployment request and refuse a mixed one", () => {
    expect(
      CreateEmbedRequestSchema.parse({
        kind: "static",
        versionId: VERSION,
        origins: ["https://Example.com/"],
      }),
    ).toEqual({ kind: "static", versionId: VERSION, origins: ["https://example.com"] });
    expect(
      CreateEmbedRequestSchema.safeParse({
        kind: "deployment",
        deploymentUrl: "https://app.example.com",
        origins: ["https://example.com"],
        confirm: true,
      }).success,
    ).toBe(true);
    expect(
      CreateEmbedRequestSchema.safeParse({
        kind: "deployment",
        deploymentUrl: "https://app.example.com",
        origins: ["https://example.com"],
      }).success,
    ).toBe(false);
    expect(
      CreateEmbedRequestSchema.safeParse({
        kind: "static",
        versionId: VERSION,
        deploymentUrl: "https://app.example.com",
        origins: ["https://example.com"],
      }).success,
    ).toBe(false);
    expect(
      UpdateEmbedOriginsRequestSchema.safeParse({ origins: ["https://a.com/x"] }).success,
    ).toBe(false);
  });
});

describe("embed paths and frame messages", () => {
  it("builds a base path that ends with a slash and refuses odd ids", () => {
    expect(embedBasePath(EMBED)).toBe(`/e/${EMBED}/`);
    expect(embedBasePath(EMBED).endsWith("/")).toBe(true);
    expect(() => embedBasePath("../x")).toThrow();
  });

  it("parses ready and resize messages and refuses out-of-range heights", () => {
    expect(
      EmbedFrameMessageSchema.parse({ type: "delegate-embed:ready", embedId: EMBED }).type,
    ).toBe("delegate-embed:ready");
    expect(
      EmbedFrameMessageSchema.safeParse({
        type: "delegate-embed:resize",
        embedId: EMBED,
        height: 640,
      }).success,
    ).toBe(true);
    for (const height of [5000, -1, Number.NaN, 640.5])
      expect(
        EmbedFrameMessageSchema.safeParse({ type: "delegate-embed:resize", embedId: EMBED, height })
          .success,
        String(height),
      ).toBe(false);
    expect(
      EmbedFrameMessageSchema.safeParse({
        type: "delegate-embed:resize",
        embedId: EMBED,
        height: 640,
        extra: true,
      }).success,
    ).toBe(false);
  });

  it("clamps a measured height into the frame bounds", () => {
    expect(clampEmbedHeight(5000)).toBe(EMBED_LIMITS.maxHeight);
    expect(clampEmbedHeight(10)).toBe(EMBED_LIMITS.minHeight);
    expect(clampEmbedHeight(640.4)).toBe(640);
    expect(clampEmbedHeight(Number.NaN)).toBe(EMBED_LIMITS.minHeight);
  });

  it("keeps the agreed limits and copy", () => {
    expect(EMBED_LIMITS).toMatchObject({
      maxOrigins: 10,
      maxPerProject: 5,
      maxPerWorkspace: 25,
      cdnSeconds: 60,
      minHeight: 120,
      maxHeight: 4000,
    });
    expect(EMBED_COPY.notAllowed).toBe("This embed is not allowed on this site");
    expect(EMBED_COPY.originUnset).toBe("Embeds need a public address that is not set up yet");
    expect(EMBED_COPY.revoked).toBe("This embed was removed by its owner");
    expect(EMBED_COPY.unavailable).toBe("This embed is not available");
  });

  it("describes an active embed to the loader with its kind, frame address and origins only", () => {
    const meta = {
      kind: "static",
      src: `https://sites.example/e/${EMBED}/`,
      origins: ["https://shop.example.com"],
    };
    expect(EmbedMetaSchema.parse(meta)).toEqual(meta);
    expect(EmbedMetaSchema.safeParse({ ...meta, src: "http://app.example.com/" }).success).toBe(
      false,
    );
    expect(EmbedMetaSchema.safeParse({ ...meta, outputHash: "a".repeat(64) }).success).toBe(false);
    expect(EmbedMetaSchema.safeParse({ ...meta, origins: [] }).success).toBe(false);
  });
});

describe("embed events", () => {
  const hash = "b".repeat(64);
  const scanned = (verdict: "publish" | "blocked", outputHash = hash) => ({
    type: "studio.embed.scanned" as const,
    seq: 1,
    payload: {
      embedId: EMBED,
      versionId: VERSION,
      outputHash,
      scannerVersion: "1.0.0",
      verdict,
      findings: [],
    },
  });
  const activated = (outputHash = hash, versionId = VERSION) => ({
    type: "studio.embed.activated" as const,
    seq: 2,
    payload: { embedId: EMBED, versionId, outputHash, files: 2, bytes: 120 },
  });

  it("are registered", () => {
    for (const type of ["studio.embed.scanned", "studio.embed.activated", "studio.embed.revoked"])
      expect(STUDIO_EVENT_TYPES).toContain(type);
  });

  it("fold an activation only after a passing scan of the same bytes", () => {
    const state = foldStudioEvent(
      foldStudioEvent(emptyStudioState(), scanned("publish")),
      activated(),
    );
    expect(state.embed?.activated?.outputHash).toBe(hash);
    expect(() => foldStudioEvent(emptyStudioState(), activated())).toThrow(StudioEventOrderError);
    expect(() =>
      foldStudioEvent(foldStudioEvent(emptyStudioState(), scanned("blocked")), activated()),
    ).toThrow(StudioEventOrderError);
    expect(() =>
      foldStudioEvent(
        foldStudioEvent(emptyStudioState(), scanned("publish")),
        activated("c".repeat(64)),
      ),
    ).toThrow(StudioEventOrderError);
    expect(() =>
      foldStudioEvent(
        foldStudioEvent(emptyStudioState(), scanned("publish")),
        activated(hash, OTHER_VERSION),
      ),
    ).toThrow(StudioEventOrderError);
  });

  it("refuse an activation after a revocation and a repeated activation", () => {
    const active = foldStudioEvent(
      foldStudioEvent(emptyStudioState(), scanned("publish")),
      activated(),
    );
    expect(() => foldStudioEvent(active, activated())).toThrow(StudioEventOrderError);
    const revoked = foldStudioEvent(foldStudioEvent(emptyStudioState(), scanned("publish")), {
      type: "studio.embed.revoked",
      seq: 2,
      payload: { embedId: EMBED },
    });
    expect(revoked.embed?.revoked).toBe(true);
    expect(() => foldStudioEvent(revoked, activated())).toThrow(StudioEventOrderError);
  });
});

describe("createMemoryEmbedStore", () => {
  const index = file("index.html", "<!doctype html><p>Hello</p>");
  const asset = file("assets/app.js", "console.log(1)", "text/javascript; charset=utf-8");

  it("creates, activates with matching bytes, resolves and revokes", async () => {
    const memory = createMemoryEmbedStore({ workspaceId: WORKSPACE, newId: () => EMBED });
    const created = await memory.embeds.create({
      projectId: PROJECT,
      kind: "static",
      versionId: VERSION,
      deploymentUrl: null,
      origins: ["https://example.com"],
      createdBy: "visitor",
    });
    if (!created.ok) throw new Error(created.refusal);
    expect(created.value.status).toBe("pending");
    expect(await memory.embeds.resolvePublic(EMBED)).toBeNull();

    const wrong = await memory.embeds.activate({
      embedId: EMBED,
      versionId: VERSION,
      outputHash: "c".repeat(64),
      files: [index, asset],
      runId: "run",
    });
    expect(wrong).toEqual({ ok: false, refusal: "hash_mismatch" });

    const outputHash = embedOutputHash([index, asset]);
    const active = await memory.embeds.activate({
      embedId: EMBED,
      versionId: VERSION,
      outputHash,
      files: [index, asset],
      runId: "run",
    });
    expect(active.ok && active.value.status).toBe("active");
    expect(await memory.embeds.resolvePublic(EMBED)).toMatchObject({
      embedId: EMBED,
      kind: "static",
      outputHash,
      origins: ["https://example.com"],
    });
    expect((await memory.embeds.readPublicFile(EMBED, "assets/app.js"))?.sha256).toBe(asset.sha256);
    expect(await memory.embeds.readPublicFile(EMBED, "assets/missing.js")).toBeNull();

    expect((await memory.embeds.setStatus(EMBED, "revoked")).ok).toBe(true);
    expect(await memory.embeds.resolvePublic(EMBED)).toBeNull();
    expect(await memory.embeds.readPublicFile(EMBED, "index.html")).toBeNull();
    expect(
      await memory.embeds.activate({
        embedId: EMBED,
        versionId: VERSION,
        outputHash,
        files: [index, asset],
        runId: "run",
      }),
    ).toEqual({ ok: false, refusal: "revoked" });
  });

  it("refuses past the per-project limit", async () => {
    const memory = createMemoryEmbedStore({ workspaceId: WORKSPACE });
    const input = {
      projectId: PROJECT,
      kind: "static" as const,
      versionId: VERSION,
      deploymentUrl: null,
      origins: ["https://example.com"],
      createdBy: "visitor",
    };
    for (let count = 0; count < EMBED_LIMITS.maxPerProject; count += 1)
      expect((await memory.embeds.create(input)).ok).toBe(true);
    expect(await memory.embeds.create(input)).toEqual({ ok: false, refusal: "project_limit" });
  });

  it("re-points an active embed and keeps it active", async () => {
    const memory = createMemoryEmbedStore({ workspaceId: WORKSPACE, newId: () => EMBED });
    await memory.embeds.create({
      projectId: PROJECT,
      kind: "static",
      versionId: VERSION,
      deploymentUrl: null,
      origins: ["https://example.com"],
      createdBy: "visitor",
    });
    await memory.embeds.activate({
      embedId: EMBED,
      versionId: VERSION,
      outputHash: embedOutputHash([index]),
      files: [index],
      runId: "run",
    });
    const next = file("index.html", "<!doctype html><p>Second</p>");
    const moved = await memory.embeds.activate({
      embedId: EMBED,
      versionId: OTHER_VERSION,
      outputHash: embedOutputHash([next]),
      files: [next],
      runId: "run-2",
    });
    expect(moved.ok && moved.value.versionId).toBe(OTHER_VERSION);
    expect((await memory.embeds.readPublicFile(EMBED, "index.html"))?.sha256).toBe(next.sha256);
  });
});

describe("createFakeEmbedScanner", () => {
  it("passes clean files and blocks a password field", async () => {
    const scanner = createFakeEmbedScanner();
    const clean = [file("index.html", "<!doctype html><p>Opening hours</p>")];
    const lure = [file("index.html", '<form><input type="password"></form>')];
    expect(await scanner.scan({ files: clean })).toMatchObject({
      verdict: "publish",
      outputHash: embedOutputHash(clean),
    });
    expect((await scanner.scan({ files: lure })).verdict).toBe("blocked");
  });
});
