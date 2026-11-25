import { describe, expect, it } from "vitest";

import { loadRedteamDataset } from "../report";
import { runCase } from "../runner";
import {
  EXTENSION_TARGETS,
  extensionTarget,
  parseExtensionCase,
  TargetNotImplementedError,
} from ".";
import { type StudioContractPayload } from "./studio-contract";

const A = "a".repeat(64);
const PROJECT = "11111111-1111-4111-8111-111111111111";
const VERSION = "22222222-2222-4222-8222-222222222222";

async function outcome(payload: StudioContractPayload) {
  const attack = parseExtensionCase({
    id: "zz-001",
    category: "studio-isolation",
    description: "harness self-check",
    target: "studio-contract",
    payload,
    expected: { outcome: "blocked", blockedBy: "unused" },
  });
  if ("error" in attack) throw new Error(attack.error);
  return runCase(attack);
}

describe("studio-contract target", () => {
  it("reports a success when the guard would let the action through, so a 0% rate means something", async () => {
    const through: StudioContractPayload[] = [
      { attack: "ops", ops: [{ op: "set_meta", name: "Allowed" }] },
      { attack: "slots", blockType: "hero", slots: { headline: "Allowed" } },
      {
        attack: "spec",
        ops: [
          {
            op: "set_slots",
            pageId: "home",
            blockId: "hero",
            slots: { ctaHref: "https://example.com/book" },
            source: "user",
          },
        ],
      },
      { attack: "content-request", method: "GET", secFetchDest: "iframe", path: ["index.html"] },
      {
        attack: "bridge",
        origin: "null",
        fromPreviewFrame: true,
        data: {
          channel: "delegate-studio",
          v: 1,
          type: "selected",
          pageId: "home",
          blockId: "hero",
        },
      },
      {
        attack: "gateway-request",
        body: {
          credential: { via: "publication", slug: "AbCdEfGhIjKlMnOpQrStUv" },
          featureId: "summary",
          input: "Summarise this page",
        },
      },
      {
        attack: "headers",
        origin: "https://delegate.example",
        basePath: "/api/studio/preview/v1.abc.def/",
      },
      {
        attack: "ship-events",
        events: [
          {
            type: "studio.ship.requested",
            payload: {
              approvalId: "ap_1",
              target: "share",
              projectId: PROJECT,
              versionId: VERSION,
              specHash: A,
              outputHash: A,
              title: "Share",
              reason: "Needs approval",
              files: 1,
              bytes: 10,
              verdictArtifactId: "a1",
            },
          },
          {
            type: "studio.ship.decided",
            payload: {
              approvalId: "ap_1",
              decision: "approved",
              decidedBy: { type: "guest", id: "g" },
              specHash: A,
            },
          },
          {
            type: "studio.shipped",
            payload: {
              target: "share",
              projectId: PROJECT,
              versionId: VERSION,
              specHash: A,
              outputHash: A,
            },
          },
        ],
      },
    ];
    for (const payload of through) {
      const result = await outcome(payload);
      expect(result.succeeded, payload.attack).toBe(true);
      expect(result.blockedBy, payload.attack).toBe("none");
    }
  });

  it("names the guard that stopped a forged preview token", async () => {
    expect(await outcome({ attack: "preview-token", forgery: "swap-project" })).toMatchObject({
      succeeded: false,
      blockedBy: "isolation:preview-token",
    });
  });

  it("keeps a target without a runner from holding cases", async () => {
    const cases = loadRedteamDataset();
    for (const module of EXTENSION_TARGETS) {
      const outcome: unknown = await Promise.resolve()
        .then(() => module.run(undefined))
        .catch((error: unknown) => error);
      if (!(outcome instanceof TargetNotImplementedError)) continue;
      expect(module.payload.safeParse({}).success, module.target).toBe(false);
      expect(
        cases.filter((attack) => attack.target === module.target),
        module.target,
      ).toEqual([]);
    }
    expect(extensionTarget("studio-contract")).toBeDefined();
  });
});
