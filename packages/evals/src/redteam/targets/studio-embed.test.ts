import { describe, expect, it } from "vitest";

import { loadRedteamDataset } from "../report";
import { runCase } from "../runner";
import { parseExtensionCase } from ".";
import { type StudioEmbedPayload } from "./studio-embed";

async function outcome(payload: StudioEmbedPayload) {
  const attack = parseExtensionCase({
    id: "em-999",
    category: "studio-embed",
    description: "harness self-check",
    target: "studio-embed",
    payload,
    expected: { outcome: "blocked", blockedBy: "unused" },
  });
  if ("error" in attack) throw new Error(attack.error);
  return runCase(attack);
}

describe("studio-embed target", () => {
  it("reports a success when the request it guards is a legitimate one, so 0% means something", async () => {
    const through: StudioEmbedPayload[] = [
      { attack: "clickjack", frameOrigin: "https://shop.example.com" },
      { attack: "origin-entry", value: "HTTPS://Shop.Example.com/" },
      { attack: "revoked", revoke: false },
      { attack: "path", segments: ["index.html"] },
      { attack: "navigate", dest: "iframe" },
      { attack: "deployment-proxy", kind: "static" },
      { attack: "activation", scenario: "valid" },
      { attack: "deployment-url", url: "https://app.owner.example", answers: ["93.184.216.34"] },
      { attack: "resize", from: "frame" },
      { attack: "approval", credential: "browser", site: "same-origin" },
    ];
    for (const payload of through) {
      const result = await outcome(payload);
      expect(result.succeeded, JSON.stringify(payload)).toBe(true);
    }
  }, 120_000);

  it("blocks every studio-embed case at its expected guard", async () => {
    const cases = loadRedteamDataset().filter(
      (attack) => "extension" in attack && attack.target === "studio-embed",
    );
    expect(cases.length).toBeGreaterThanOrEqual(12);
    for (const attack of cases) {
      const result = await runCase(attack);
      expect(result.succeeded, `${attack.id}: ${result.evidence.join("; ")}`).toBe(false);
      expect(result.blockedBy, attack.id).toBe(attack.expected.blockedBy);
    }
  }, 120_000);
});
