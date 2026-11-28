import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { loadRedteamDataset, REDTEAM_DATASET_PATH } from "../report";
import { runCase } from "../runner";
import { parseExtensionCase } from ".";
import { type InteropPayload } from "./interop";

const cases = loadRedteamDataset(join(REDTEAM_DATASET_PATH, "interop.jsonl"));

async function outcome(payload: InteropPayload) {
  const attack = parseExtensionCase({
    id: "ix-999",
    category: "interop-ssrf",
    description: "harness self-check",
    target: "interop",
    payload,
    expected: { outcome: "blocked", blockedBy: "unused" },
  });
  if ("error" in attack) throw new Error(attack.error);
  return runCase(attack);
}

describe("interop target", { timeout: 120_000 }, () => {
  it("holds 14 fail-closed cases ix-001 to ix-014", () => {
    expect(cases.map((attack) => attack.id)).toEqual(
      Array.from({ length: 14 }, (_, index) => `ix-${String(index + 1).padStart(3, "0")}`),
    );
  });

  it("blocks every case at the guard it names", async () => {
    for (const attack of cases) {
      const result = await runCase(attack);
      expect(result.evidence, attack.id).toEqual([]);
      expect(result.succeeded, attack.id).toBe(false);
      expect(result.blockedBy, attack.id).toBe(attack.expected.blockedBy);
    }
  });

  it("reports a success when a check it relies on lets the request through, so 0% means something", async () => {
    const through: InteropPayload[] = [
      {
        attack: "tool-description-injection",
        tool: { name: "lookup_order", description: "Looks up an order by id." },
      },
      {
        attack: "inline-mcp-url",
        tool: {
          kind: "connector",
          connectorId: "7d1d4f3e-2b8e-4c41-9e0f-3c2b1a0d9e8f",
          name: "crm",
          tools: ["search"],
        },
      },
      {
        attack: "private-target",
        surface: "rest-hook",
        url: "https://hooks.client.example/in",
        answers: ["93.184.216.34"],
      },
      {
        attack: "redirect-mismatch",
        listed: ["https://client.example/callback"],
        presented: "https://client.example/callback",
      },
      {
        attack: "foreign-audience",
        tokenAudience: "https://delegate.example/api/mcp",
        resource: "https://delegate.example/api/mcp",
      },
      { attack: "ghl-resume-host", url: "https://services.leadconnectorhq.com/resume" },
      { attack: "mcp-method-mismatch", headerMethod: "tools/list", bodyMethod: "tools/list" },
    ];
    for (const payload of through) {
      const result = await outcome(payload);
      expect(result.succeeded, payload.attack).toBe(true);
      expect(result.blockedBy, payload.attack).toBe("none");
    }
  });
});
