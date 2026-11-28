import { describe, expect, it } from "vitest";

import { AI_KEY_PATTERN, AiGatewayRequestSchema, AiGatewayResponseSchema } from "./ai";
import { acceptFrameMessage, BRIDGE_CHANNEL, parseFrameMessage, storageNamespace } from "./bridge";
import { BANNED_COPY_PATTERNS, STUDIO_COPY } from "./copy";
import {
  emptyStudioState,
  foldStudioEvent,
  STUDIO_EVENT_PAYLOADS,
  StudioEventOrderError,
  type StudioEventLike,
} from "./events";
import { STUDIO_EVENT_TYPES } from "./ids";
import {
  contentPath,
  contentSecurityPolicy,
  decideContentRequest,
  FORBIDDEN_CONTENT_HEADERS,
  REQUIRED_CONTENT_HEADERS,
  studioContentHeaders,
} from "./isolation";
import { ChangeRequestSchema, StudioInputSchema, UNIT_ROUTING } from "./mission";
import { aiKeyLookup, createPreviewTokens, newAiKey, outputHash, publicationSlug } from "./node";
import { quotaLimit, STUDIO_QUOTAS } from "./quota";
import { PUBLICATION_SLUG_PATTERN, StudioShipInputSchema } from "./ship";
import { FilePathSchema, PREVIEW_TOKEN_PATTERN, previewBasePath } from "./version";

const PROJECT = "11111111-1111-4111-8111-111111111111";
const VERSION = "22222222-2222-4222-8222-222222222222";
const HASH_A = "a".repeat(64);
const HASH_B = "b".repeat(64);

describe("mission input", () => {
  it("accepts a create request and both kinds of change, and nothing in between", () => {
    const create = { mode: "create", projectId: PROJECT, brief: "A habit tracker" };
    expect(StudioInputSchema.safeParse({ ...create, scaffoldVersionId: VERSION }).success).toBe(
      true,
    );
    expect(StudioInputSchema.safeParse(create).success).toBe(false);
    const change = { mode: "change", projectId: PROJECT, parentVersionId: VERSION };
    expect(ChangeRequestSchema.safeParse({ ...change, request: "Make it warmer" }).success).toBe(
      true,
    );
    expect(
      ChangeRequestSchema.safeParse({
        ...change,
        ops: [{ op: "set_theme", theme: { themeId: "night" } }],
      }).success,
    ).toBe(true);
    expect(ChangeRequestSchema.safeParse(change).success).toBe(false);
    expect(
      ChangeRequestSchema.safeParse({
        ...change,
        request: "x",
        ops: [{ op: "set_theme", theme: {} }],
      }).success,
    ).toBe(false);
  });

  it("routes each kind of unit to one model role, and code units to no model", () => {
    expect(UNIT_ROUTING).toEqual({
      scaffold: "code",
      brief: "fast",
      compose: "planner",
      edit: "planner",
      fill: "worker",
      fix: "worker",
      user: "code",
    });
  });

  it("keeps pull-request output away from workflow files and parent directories", () => {
    const ship = {
      target: "pull_request",
      projectId: PROJECT,
      versionId: VERSION,
      repo: "octo/site",
    };
    expect(StudioShipInputSchema.parse(ship)).toMatchObject({ directory: "site" });
    for (const directory of [".github/workflows", "../outside", "/abs", "a/../../b"])
      expect(StudioShipInputSchema.safeParse({ ...ship, directory }).success, directory).toBe(
        false,
      );
    expect(
      StudioShipInputSchema.safeParse({
        target: "share",
        projectId: PROJECT,
        versionId: VERSION,
        expiresInDays: 31,
      }).success,
    ).toBe(false);
  });

  it("only allows safe relative file paths in a project", () => {
    for (const path of ["index.html", "book/index.html", "assets/kit.js"])
      expect(FilePathSchema.safeParse(path).success, path).toBe(true);
    for (const path of ["../secret", "/etc/passwd", "a/../b", ".env", "a//b/./c", "A.html", ""])
      expect(FilePathSchema.safeParse(path).success, path).toBe(false);
  });
});

describe("studio events", () => {
  const unit = (id: string, source: "model" | "default"): StudioEventLike => ({
    type: "studio.unit.settled",
    seq: 1,
    payload: {
      unitId: `u_${id.padStart(24, "0")}`,
      step: "fill",
      kind: "fill",
      source,
      attempts: source === "model" ? 1 : 4,
      modelsTried: source === "model" ? 1 : 2,
      failures: source === "model" ? [] : ["no_json", "schema_invalid"],
      ops: [],
    },
  });
  const request: StudioEventLike = {
    type: "studio.ship.requested",
    seq: 5,
    payload: {
      approvalId: "ap_1",
      target: "share",
      projectId: PROJECT,
      versionId: VERSION,
      specHash: HASH_A,
      outputHash: HASH_B,
      kitVersion: "0.0.1",
      title: "Share Paws of Leeds",
      reason: "Publishing a public page needs approval",
      files: 3,
      bytes: 4_200,
      verdictArtifactId: "art_1",
    },
  };
  const approved: StudioEventLike = {
    type: "studio.ship.decided",
    seq: 6,
    payload: {
      approvalId: "ap_1",
      decision: "approved",
      decidedBy: { type: "guest", id: "g1" },
      specHash: HASH_A,
    },
  };
  const shipped = (specHash: string): StudioEventLike => ({
    type: "studio.shipped",
    seq: 7,
    payload: {
      target: "share",
      projectId: PROJECT,
      versionId: VERSION,
      specHash,
      outputHash: HASH_B,
    },
  });

  it("has a payload schema for every studio event type", () => {
    expect(Object.keys(STUDIO_EVENT_PAYLOADS).sort()).toEqual([...STUDIO_EVENT_TYPES].sort());
  });

  it("counts settled units once each and separates model fills from defaults", () => {
    const state = [unit("1", "model"), unit("2", "default"), unit("1", "model")].reduce(
      (current, event) => foldStudioEvent(current, event),
      emptyStudioState(),
    );
    expect(state.units).toMatchObject({ settled: 2, model: 1, default: 1, failures: 2 });
  });

  it("refuses a shipped event without an approval of the same bytes", () => {
    const pending = foldStudioEvent(undefined, request);
    expect(() => foldStudioEvent(pending, shipped(HASH_A))).toThrow(StudioEventOrderError);
    const ok = foldStudioEvent(pending, approved);
    expect(() => foldStudioEvent(ok, shipped(HASH_B))).toThrow(
      /does not match the approved request/,
    );
    expect(foldStudioEvent(ok, shipped(HASH_A)).ship?.shipped?.specHash).toBe(HASH_A);
  });

  it("refuses an approval that names a different version than the request showed", () => {
    const pending = foldStudioEvent(undefined, request);
    const swapped: StudioEventLike = {
      type: "studio.ship.decided",
      seq: 6,
      payload: {
        approvalId: "ap_1",
        decision: "approved",
        decidedBy: { type: "guest", id: "g1" },
        specHash: HASH_B,
      },
    };
    expect(() => foldStudioEvent(pending, swapped)).toThrow(/different version/);
    expect(() => foldStudioEvent(foldStudioEvent(pending, approved), approved)).toThrow(
      /no pending request/,
    );
  });

  it("lets the real version replace the scaffold version, once", () => {
    const committed = (number: number, status: "scaffold" | "checked"): StudioEventLike => ({
      type: "studio.version.committed",
      seq: number + 1,
      payload: {
        projectId: PROJECT,
        versionId: VERSION,
        number,
        parentVersionId: null,
        specHash: HASH_A,
        outputHash: HASH_B,
        kitVersion: "0.0.1",
        mode: "model",
        status,
        blocks: { total: 2, model: 2, default: 0, user: 0, sample: 0 },
      },
    });
    const state = foldStudioEvent(
      foldStudioEvent(undefined, committed(0, "scaffold")),
      committed(1, "checked"),
    );
    expect(state.version?.number).toBe(1);
    expect(() => foldStudioEvent(state, committed(2, "checked"))).toThrow(StudioEventOrderError);
  });
});

describe("content isolation", () => {
  const input = {
    origin: "https://delegate.example",
    basePath: previewBasePath("v1.abc.def"),
    kind: "document" as const,
    mediaType: "text/html; charset=utf-8",
    hosted: false,
  };

  it("sandboxes every response into an opaque origin with no network and one script directory", () => {
    const csp = contentSecurityPolicy(input);
    expect(csp.startsWith("sandbox allow-scripts;")).toBe(true);
    expect(csp).not.toContain("allow-same-origin");
    expect(csp).not.toContain("unsafe-inline");
    expect(csp).not.toContain("'self'; script");
    expect(csp).toContain("default-src 'none'");
    expect(csp).toContain("connect-src 'none'");
    expect(csp).toContain("form-action 'none'");
    expect(csp).toContain("frame-ancestors 'self'");
    expect(csp).toContain(
      "script-src https://delegate.example/api/studio/preview/v1.abc.def/assets/",
    );
  });

  it("sends the full header set and never a cookie or a CORS grant", () => {
    const headers = studioContentHeaders(input);
    for (const name of REQUIRED_CONTENT_HEADERS) expect(headers[name], name).toBeTruthy();
    for (const name of FORBIDDEN_CONTENT_HEADERS) expect(headers[name], name).toBeUndefined();
    expect(headers["X-Robots-Tag"]).toContain("noindex");
    expect(headers["Cache-Control"]).toBe("private, no-store");
    expect(studioContentHeaders({ ...input, hosted: true })["Cache-Control"]).toContain(
      "s-maxage=60",
    );
  });

  it("refuses to build a policy for anything but a content path on a plain origin", () => {
    expect(() => contentSecurityPolicy({ ...input, basePath: "/api/runs/" })).toThrow();
    expect(() =>
      contentSecurityPolicy({ ...input, origin: "https://a.example/ ; script-src *" }),
    ).toThrow();
  });

  it("serves documents only into a frame and assets only as subresources", () => {
    const decide = (secFetchDest: string | null, path: string | null, method = "GET") =>
      decideContentRequest({ method, secFetchDest, path });
    expect(decide("iframe", "index.html")).toEqual({ serve: true, kind: "document" });
    expect(decide("document", "index.html")).toEqual({ serve: false, reason: "not_framed" });
    expect(decide(null, "index.html")).toEqual({ serve: false, reason: "wrong_destination" });
    expect(decide("empty", "index.html")).toEqual({ serve: false, reason: "wrong_destination" });
    expect(decide("script", "assets/kit.js")).toEqual({ serve: true, kind: "asset" });
    expect(decide("iframe", "assets/kit.js")).toEqual({
      serve: false,
      reason: "wrong_destination",
    });
    expect(decide("iframe", "index.html", "POST")).toEqual({ serve: false, reason: "method" });
    expect(decide("iframe", contentPath(["..", "runs"]))).toEqual({
      serve: false,
      reason: "bad_path",
    });
    expect(contentPath(undefined)).toBe("index.html");
    expect(contentPath(["book", "index.html"])).toBe("book/index.html");
  });
});

describe("bridge", () => {
  const frame = {};
  const message = {
    channel: BRIDGE_CHANNEL,
    v: 1,
    type: "selected",
    pageId: "home",
    blockId: "hero",
  };

  it("accepts a typed message only from the preview frame's opaque origin", () => {
    expect(
      acceptFrameMessage({ source: frame, origin: "null", data: message }, frame),
    ).toMatchObject({ type: "selected" });
    expect(acceptFrameMessage({ source: {}, origin: "null", data: message }, frame)).toBeNull();
    expect(
      acceptFrameMessage(
        { source: frame, origin: "https://delegate.example", data: message },
        frame,
      ),
    ).toBeNull();
    expect(acceptFrameMessage({ source: frame, origin: "null", data: message }, null)).toBeNull();
  });

  it("rejects unknown message types, extra fields and oversized storage values", () => {
    expect(parseFrameMessage({ ...message, type: "eval", code: "1" })).toBeNull();
    expect(parseFrameMessage({ ...message, cookie: "x" })).toBeNull();
    expect(
      parseFrameMessage({
        channel: BRIDGE_CHANNEL,
        v: 1,
        type: "storage.set",
        requestId: "abc123",
        key: "habits",
        value: "x".repeat(70_000),
      }),
    ).toBeNull();
    expect(storageNamespace({ projectId: PROJECT })).not.toBe(
      storageNamespace({ slug: "s".repeat(22) }),
    );
  });
});

describe("preview tokens and keys", () => {
  const tokens = createPreviewTokens("a-session-secret-of-enough-length");
  const now = new Date("2026-11-25T12:00:00Z");
  const claims = {
    v: 1 as const,
    projectId: PROJECT,
    versionId: VERSION,
    workspaceId: "33333333-3333-4333-8333-333333333333",
    userId: "44444444-4444-4444-8444-444444444444",
    expiresAt: Math.floor(now.getTime() / 1_000) + 900,
  };

  it("round-trips signed claims and matches the published token pattern", () => {
    const token = tokens.sign(claims);
    expect(token).toMatch(PREVIEW_TOKEN_PATTERN);
    expect(tokens.verify(token, now)).toEqual(claims);
  });

  it("rejects expired, tampered, re-keyed and malformed tokens", () => {
    const token = tokens.sign(claims);
    expect(tokens.verify(token, new Date(now.getTime() + 901_000))).toBeNull();
    const [version, body, signature] = token.split(".");
    const forged = Buffer.from(JSON.stringify({ ...claims, projectId: VERSION })).toString(
      "base64url",
    );
    expect(tokens.verify(`${version ?? ""}.${forged}.${signature ?? ""}`, now)).toBeNull();
    expect(createPreviewTokens("another-secret-of-enough-length").verify(token, now)).toBeNull();
    expect(tokens.verify(`${version ?? ""}.${body ?? ""}`, now)).toBeNull();
    expect(tokens.verify("", now)).toBeNull();
    expect(() => createPreviewTokens("short")).toThrow();
  });

  it("creates publishable keys that are stored only as a prefix and a hash", () => {
    const created = newAiKey();
    expect(created.key).toMatch(AI_KEY_PATTERN);
    expect(aiKeyLookup(created.key)).toEqual({ prefix: created.prefix, keyHash: created.keyHash });
    expect(created.keyHash).not.toContain(created.key.slice(13));
    expect(publicationSlug()).toMatch(PUBLICATION_SLUG_PATTERN);
  });

  it("hashes an output by path and content, whatever the file order", () => {
    const files = [
      { path: "index.html", sha256: HASH_A },
      { path: "assets/kit.js", sha256: HASH_B },
    ];
    expect(outputHash(files)).toBe(outputHash([...files].reverse()));
    expect(outputHash(files)).not.toBe(
      outputHash([
        { path: "index.html", sha256: HASH_B },
        { path: "assets/kit.js", sha256: HASH_B },
      ]),
    );
  });
});

describe("gateway contract", () => {
  it("has no free-form prompt field: a request names a declared feature and carries one input", () => {
    const request = {
      credential: { via: "publication", slug: "s".repeat(22) },
      featureId: "summary",
      input: "Long text",
    };
    expect(AiGatewayRequestSchema.safeParse(request).success).toBe(true);
    for (const extra of ["system", "prompt", "model", "messages", "tools", "temperature"])
      expect(AiGatewayRequestSchema.safeParse({ ...request, [extra]: "x" }).success, extra).toBe(
        false,
      );
    expect(AiGatewayRequestSchema.safeParse({ ...request, input: "x".repeat(2_001) }).success).toBe(
      false,
    );
  });

  it("types every answer and every refusal", () => {
    expect(
      AiGatewayResponseSchema.safeParse({
        ok: false,
        error: { code: "at_capacity", message: STUDIO_COPY.aiAtCapacity, retryAfterSeconds: 30 },
      }).success,
    ).toBe(true);
    expect(
      AiGatewayResponseSchema.safeParse({
        ok: true,
        featureId: "triage",
        output: { kind: "classify", label: "urgent", confidence: "high" },
        servedBy: { provider: "p", model: "m" },
        remainingToday: 199,
      }).success,
    ).toBe(true);
  });

  it("gives guests the smaller allowance where one is defined", () => {
    expect(quotaLimit("ai.project.day", true)).toBeLessThan(quotaLimit("ai.project.day", false));
    expect(quotaLimit("ai.global.minute", true)).toBe(STUDIO_QUOTAS["ai.global.minute"].limit);
  });
});

describe("honest copy", () => {
  it("flags placeholder text and invented proof", () => {
    const flagged = (text: string) => BANNED_COPY_PATTERNS.some((pattern) => pattern.test(text));
    expect(flagged("Lorem ipsum dolor sit amet")).toBe(true);
    expect(flagged("Trusted by 10,000+ dog owners")).toBe(true);
    expect(flagged("98% of customers recommend us")).toBe(true);
    expect(flagged("Walks in Headingley and Meanwood, Monday to Saturday")).toBe(false);
  });
});
