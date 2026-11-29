import { describe, expect, it } from "vitest";

import { AgentBundleSchema, exportedModel, importedModel, portableSpec } from "./bundle";
import { agentSpecHash } from "./hash";
import { AgentSpecSchema, isSharedPublicly, memoryEnabled } from "./spec";

const V1 = {
  name: "Support triage",
  slug: "support-triage",
  description: "",
  instructions: "Sort each new ticket by urgency and say why.",
  roles: { main: "worker" },
  tools: [],
  knowledge: [],
  triggers: [],
  evals: [],
  approvals: { sideEffects: "ask" },
  version: 1,
};

const SAVED_ID = "8c1f5e7a-3b2d-4f6e-9a1c-2d3e4f5a6b7c";

describe("agent spec version 2", () => {
  it("parses a saved version 1 spec unchanged, so its stored hash still matches", () => {
    const parsed = AgentSpecSchema.parse(V1);
    expect(parsed).toEqual(V1);
    expect(agentSpecHash(parsed)).toBe(agentSpecHash(AgentSpecSchema.parse(parsed)));
    expect(memoryEnabled(parsed)).toBe(false);
    expect(isSharedPublicly(parsed)).toBe(false);
  });

  it("accepts the identity, work field, knowledge prompt, memory, model and share settings", () => {
    const spec = AgentSpecSchema.parse({
      ...V1,
      version: 2,
      identityPrompt: "You are Ada, the support desk of Northwind Bakery, on its site and app.",
      workField: {
        domain: "Bakery orders and delivery",
        scope: "Orders, delivery slots, allergens. Not recipes.",
        responsibilities: ["Answer order questions", "Explain delivery slots"],
      },
      knowledgePrompt: "Prefer the price list over older pages and cite every price.",
      memory: { enabled: true, perVisitor: true, global: false, retentionDays: 30 },
      model: { kind: "own", credentialId: SAVED_ID, providerId: "anthropic", model: "m-1" },
      share: { public: true },
    });
    expect(spec.version).toBe(2);
    expect(memoryEnabled(spec)).toBe(true);
    expect(isSharedPublicly(spec)).toBe(true);
    expect(
      memoryEnabled({
        ...spec,
        memory: { enabled: true, perVisitor: false, global: false, retentionDays: 9 },
      }),
    ).toBe(false);
  });

  it("exports the model choice without the key reference and imports it onto a local key or free", () => {
    const own = {
      kind: "own" as const,
      credentialId: SAVED_ID,
      providerId: "anthropic",
      model: "m-1",
    };
    const exported = exportedModel(own);
    expect(exported).toEqual({ kind: "own", providerId: "anthropic", model: "m-1" });
    expect(JSON.stringify(exported)).not.toContain(SAVED_ID);
    expect(importedModel(exported, [])).toEqual({ kind: "free" });
    expect(
      importedModel(exported, [
        { id: "11111111-2222-4333-8444-555555555555", providerId: "openai", usable: true },
      ]),
    ).toEqual({ kind: "free" });
    expect(
      importedModel(exported, [
        { id: "11111111-2222-4333-8444-555555555555", providerId: "anthropic", usable: false },
      ]),
    ).toEqual({ kind: "free" });
    expect(
      importedModel(exported, [
        { id: "11111111-2222-4333-8444-555555555555", providerId: "anthropic", usable: true },
      ]),
    ).toEqual({
      kind: "own",
      credentialId: "11111111-2222-4333-8444-555555555555",
      providerId: "anthropic",
      model: "m-1",
    });
    const spec = AgentSpecSchema.parse({ ...V1, model: own });
    expect(portableSpec(spec)).not.toHaveProperty("model");
  });

  it("validates a bundle file", () => {
    const bundle = {
      format: "delegate.agent-bundle",
      schemaVersion: 1,
      exportedAt: "2026-11-29T10:00:00.000Z",
      agent: { spec: V1, model: { kind: "free" } },
      knowledge: [
        {
          kind: "file",
          title: "prices.md",
          mediaType: "text/markdown",
          sourceUrl: null,
          bytes: 10,
          text: "Bread 3 EUR",
        },
      ],
      sections: { tasks: [] },
    };
    expect(AgentBundleSchema.safeParse(bundle).success).toBe(true);
    expect(AgentBundleSchema.safeParse({ ...bundle, schemaVersion: 2 }).success).toBe(false);
    expect(AgentBundleSchema.safeParse({ ...bundle, sections: { "Bad Name": 1 } }).success).toBe(
      false,
    );
    expect(
      AgentBundleSchema.safeParse({
        ...bundle,
        agent: {
          spec: V1,
          model: { kind: "own", credentialId: SAVED_ID, providerId: "a", model: "m" },
        },
      }).success,
    ).toBe(false);
  });
});
