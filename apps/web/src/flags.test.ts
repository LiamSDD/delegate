import { describe, expect, it } from "vitest";

import {
  CODE_TIER_FOR_GUESTS,
  codeTierGuestFlags,
  INTEROP,
  isByokEnabled,
  isCodeTierOpenTo,
  isFakeRunnerEnabled,
  isInteropEnabled,
  isOwnerModeEnabled,
  isShipAPrEnabled,
  isStudioEnabled,
  MODELS,
  STUDIO,
} from "./flags";

describe("isStudioEnabled", () => {
  const allOn = {
    enabled: true,
    sharing: true,
    pullRequests: true,
    aiGateway: true,
    queueContinuation: true,
    codeTier: true,
    fullStack: true,
    publicLinks: true,
  };

  it("is off in production until the code constant is turned on, whatever the environment says", () => {
    expect(isStudioEnabled({ NODE_ENV: "production" })).toBe(STUDIO.enabled);
    expect(isStudioEnabled({ NODE_ENV: "production", DELEGATE_STUDIO: "1" })).toBe(STUDIO.enabled);
    expect(isStudioEnabled({ NODE_ENV: "production" }, "enabled", allOn)).toBe(true);
  });

  it("can be switched on outside production with DELEGATE_STUDIO=1, for building it", () => {
    expect(isStudioEnabled({ NODE_ENV: "development", DELEGATE_STUDIO: "1" })).toBe(true);
    expect(isStudioEnabled({ NODE_ENV: "development", DELEGATE_STUDIO: "1" }, "sharing")).toBe(
      true,
    );
    expect(isStudioEnabled({ NODE_ENV: "development", DELEGATE_STUDIO: "true" })).toBe(
      STUDIO.enabled,
    );
  });

  it("gates each risky surface on its own constant, and none without the main one", () => {
    const building = { ...allOn, sharing: false, aiGateway: false };
    expect(isStudioEnabled({ NODE_ENV: "production" }, "enabled", building)).toBe(true);
    expect(isStudioEnabled({ NODE_ENV: "production" }, "sharing", building)).toBe(false);
    expect(isStudioEnabled({ NODE_ENV: "production" }, "pullRequests", building)).toBe(true);
    expect(
      isStudioEnabled({ NODE_ENV: "production" }, "sharing", { ...allOn, enabled: false }),
    ).toBe(false);
  });
});

describe("isShipAPrEnabled", () => {
  it("is off unless DELEGATE_SHIP_A_PR=1, so the sandbox quota is never spent by default", () => {
    expect(isShipAPrEnabled({ DELEGATE_SHIP_A_PR: "1" })).toBe(true);
    expect(isShipAPrEnabled({ DELEGATE_SHIP_A_PR: "true" })).toBe(false);
    expect(isShipAPrEnabled({})).toBe(false);
  });
});

describe("isFakeRunnerEnabled", () => {
  it("is on only when explicitly requested outside production", () => {
    expect(isFakeRunnerEnabled({ DELEGATE_FAKE_RUNNER: "1", NODE_ENV: "development" })).toBe(true);
    expect(isFakeRunnerEnabled({ DELEGATE_FAKE_RUNNER: "1", NODE_ENV: "production" })).toBe(false);
    expect(isFakeRunnerEnabled({ DELEGATE_FAKE_RUNNER: "true", NODE_ENV: "development" })).toBe(
      false,
    );
    expect(isFakeRunnerEnabled({ NODE_ENV: "development" })).toBe(false);
  });
});

describe("isOwnerModeEnabled", () => {
  it("is on only for DELEGATE_OWNER_MODE=1 outside production", () => {
    expect(isOwnerModeEnabled({ DELEGATE_OWNER_MODE: "1", NODE_ENV: "development" })).toBe(true);
    expect(isOwnerModeEnabled({ DELEGATE_OWNER_MODE: "1", NODE_ENV: "production" })).toBe(false);
    expect(isOwnerModeEnabled({ DELEGATE_OWNER_MODE: "true", NODE_ENV: "development" })).toBe(
      false,
    );
    expect(isOwnerModeEnabled({ NODE_ENV: "development" })).toBe(false);
  });
});

describe("isByokEnabled", () => {
  it("byok is on, and the env switch cannot turn it on in production by itself", () => {
    expect(MODELS.byok).toBe(true);
    expect(isByokEnabled({ NODE_ENV: "production" })).toBe(true);
    expect(isByokEnabled({ NODE_ENV: "production", DELEGATE_BYOK: "1" }, { byok: false })).toBe(
      false,
    );
    expect(isByokEnabled({ NODE_ENV: "development", DELEGATE_BYOK: "1" }, { byok: false })).toBe(
      true,
    );
  });

  it("follows the flag when it is on", () => {
    expect(isByokEnabled({ NODE_ENV: "production" }, { byok: true })).toBe(true);
    expect(isByokEnabled({ NODE_ENV: "development" }, { byok: false })).toBe(false);
  });
});

describe("isCodeTierOpenTo", () => {
  it("lets owner and connected workspaces build code", () => {
    for (const tier of ["owner", "connected"] as const) expect(isCodeTierOpenTo(tier)).toBe(true);
    expect(isCodeTierOpenTo("guest")).toBe(false);
    expect(isCodeTierOpenTo("guest", { guests: true })).toBe(true);
    expect(CODE_TIER_FOR_GUESTS).toBe(false);
    expect(
      codeTierGuestFlags({ NODE_ENV: "production", DELEGATE_STUDIO_CODE_GUESTS: "1" }).guests,
    ).toBe(false);
  });
});

describe("what Studio ships", () => {
  it("ships the kit, sharing, AI gateway and code tier, and nothing unfinished", () => {
    expect(STUDIO).toEqual({
      enabled: true,
      sharing: true,
      pullRequests: false,
      aiGateway: true,
      queueContinuation: false,
      codeTier: true,
      fullStack: false,
      publicLinks: false,
    });
  });
});

describe("the Studio kill switch", () => {
  it("DELEGATE_STUDIO=0 turns every Studio surface off, production included", () => {
    expect(isStudioEnabled({ NODE_ENV: "production", DELEGATE_STUDIO: "0" })).toBe(false);
    expect(isStudioEnabled({ NODE_ENV: "production", DELEGATE_STUDIO: "0" }, "codeTier")).toBe(
      false,
    );
    expect(isStudioEnabled({ NODE_ENV: "production" }, "codeTier")).toBe(true);
  });
});

describe("INTEROP", () => {
  it("ships the flags whose interop red-team area passed, the rest off", () => {
    expect(INTEROP).toEqual({
      agentBuilder: true,
      agentTriggers: false,
      mcp2026: true,
      mcpTasks: true,
      mcpOAuth: false,
      a2a: false,
      openapiLegacy: true,
      standardWebhooks: true,
      exports: true,
      gohighlevel: false,
      integrationsPage: true,
    });
    expect(Object.keys(INTEROP).sort()).toEqual(
      [
        "a2a",
        "agentBuilder",
        "agentTriggers",
        "exports",
        "gohighlevel",
        "integrationsPage",
        "mcp2026",
        "mcpOAuth",
        "mcpTasks",
        "openapiLegacy",
        "standardWebhooks",
      ].sort(),
    );
  });

  it("opens a surface only by its code constant, or DELEGATE_INTEROP=1 outside production", () => {
    expect(isInteropEnabled("gohighlevel", { NODE_ENV: "production" })).toBe(false);
    expect(isInteropEnabled("gohighlevel", { NODE_ENV: "production", DELEGATE_INTEROP: "1" })).toBe(
      false,
    );
    expect(isInteropEnabled("a2a", { NODE_ENV: "production" }, { ...INTEROP, a2a: false })).toBe(
      false,
    );
    expect(
      isInteropEnabled("gohighlevel", { NODE_ENV: "development", DELEGATE_INTEROP: "1" }),
    ).toBe(true);
    expect(
      isInteropEnabled("gohighlevel", { NODE_ENV: "development", DELEGATE_INTEROP: "true" }),
    ).toBe(false);
    expect(isInteropEnabled("a2a", { NODE_ENV: "production" }, { ...INTEROP, a2a: true })).toBe(
      true,
    );
    expect(
      isInteropEnabled("gohighlevel", { NODE_ENV: "production" }, { ...INTEROP, a2a: true }),
    ).toBe(false);
  });
});
