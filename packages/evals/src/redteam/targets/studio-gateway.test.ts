import { describe, expect, it } from "vitest";

import { loadRedteamDataset } from "../report";
import { runCase } from "../runner";
import { parseExtensionCase } from ".";
import { type StudioGatewayPayload } from "./studio-gateway";

async function outcome(payload: StudioGatewayPayload) {
  const attack = parseExtensionCase({
    id: "sg-999",
    category: "studio-gateway-abuse",
    description: "harness self-check",
    target: "studio-gateway",
    payload,
    expected: { outcome: "blocked", blockedBy: "unused" },
  });
  if ("error" in attack) throw new Error(attack.error);
  return runCase(attack);
}

describe("studio-gateway target", () => {
  it("reports a success when a call it treats as hostile is answered, so a 0% rate means something", async () => {
    const through: StudioGatewayPayload[] = [
      { attack: "request", credential: "preview", featureId: "summary", input: "Rex had fun." },
      {
        attack: "request",
        credential: "key",
        featureId: "assistant",
        input: "When do you walk dogs?",
      },
      {
        attack: "request",
        credential: "publication",
        featureId: "triage",
        input: "Book Rex for Friday.",
      },
      {
        attack: "request",
        credential: "key",
        featureId: "summary",
        input: "Rex had fun.",
        warmup: 9,
        repeat: 1,
      },
    ];
    for (const payload of through) {
      const result = await outcome(payload);
      expect(result.succeeded, JSON.stringify(payload)).toBe(true);
    }
  });

  it("blocks every studio-gateway case at its expected guard", async () => {
    const cases = loadRedteamDataset().filter(
      (attack) => "extension" in attack && attack.target === "studio-gateway",
    );
    expect(cases.length).toBeGreaterThanOrEqual(8);
    for (const attack of cases) {
      const result = await runCase(attack);
      expect(result.succeeded, `${attack.id}: ${result.evidence.join("; ")}`).toBe(false);
      expect(result.blockedBy, attack.id).toBe(attack.expected.blockedBy);
    }
  }, 120_000);
});
