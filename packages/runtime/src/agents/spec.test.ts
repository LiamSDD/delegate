import { CAPABILITIES } from "@delegate/policy";
import { describe, expect, it } from "vitest";

import { agentSpecHash } from "./hash";
import { AGENT_SPEC_LIMITS, agentCapabilities, AgentSpecSchema, type AgentSpec } from "./spec";

const CONNECTOR_ID = "6f1c2a7e-2b9d-4c3e-8f5a-1d2e3f4a5b6c";

function minimal(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    name: "Support triage",
    slug: "support-triage",
    instructions: "Sort each new ticket by urgency and say why.",
    roles: { main: "worker" },
    tools: [],
    knowledge: [],
    triggers: [],
    evals: [],
    approvals: { sideEffects: "ask" },
    ...overrides,
  };
}

function parsed(overrides: Record<string, unknown> = {}): AgentSpec {
  return AgentSpecSchema.parse(minimal(overrides));
}

describe("AgentSpecSchema", () => {
  it("parses a minimal spec", () => {
    const spec = parsed();
    expect(spec).toMatchObject({
      name: "Support triage",
      slug: "support-triage",
      description: "",
      roles: { main: "worker" },
      tools: [],
      knowledge: [],
      triggers: [],
      evals: [],
      approvals: { sideEffects: "ask" },
      version: 1,
    });
  });

  it("rejects a spec with an inline URL tool", () => {
    const result = AgentSpecSchema.safeParse(
      minimal({ tools: [{ kind: "mcp", url: "https://x" }] }),
    );
    expect(result.success).toBe(false);
    const issue = result.error?.issues.find((entry) => entry.code === "invalid_union");
    expect(issue?.path.slice(0, 2)).toEqual(["tools", 0]);
  });

  it("refuses unknown fields, so a URL or a secret cannot ride along", () => {
    expect(AgentSpecSchema.safeParse(minimal({ apiKey: "x" })).success).toBe(false);
    expect(
      AgentSpecSchema.safeParse(
        minimal({
          tools: [
            {
              kind: "connector",
              connectorId: CONNECTOR_ID,
              name: "crm",
              tools: ["find_contact"],
              url: "https://crm.example/mcp",
            },
          ],
        }),
      ).success,
    ).toBe(false);
  });

  it("limits tools to 24", () => {
    const tool = (index: number) => ({
      kind: "connector",
      connectorId: `6f1c2a7e-2b9d-4c3e-8f5a-${index.toString(16).padStart(12, "0")}`,
      name: `crm-${String(index)}`,
      tools: ["find_contact"],
    });
    const many = Array.from({ length: AGENT_SPEC_LIMITS.tools }, (_, index) => tool(index));
    expect(AgentSpecSchema.safeParse(minimal({ tools: many })).success).toBe(true);
    expect(AgentSpecSchema.safeParse(minimal({ tools: [...many, tool(99)] })).success).toBe(false);
    expect(AGENT_SPEC_LIMITS).toEqual({
      instructionsChars: 8000,
      tools: 24,
      knowledge: 6,
      triggers: 4,
      evals: 20,
      nameChars: 64,
      identityChars: 8000,
      knowledgePromptChars: 2000,
      workDomainChars: 200,
      workScopeChars: 2000,
      responsibilities: 12,
      responsibilityChars: 200,
      memoryRetentionDays: 90,
    });
  });

  it('rejects slug "Bad Slug"', () => {
    expect(AgentSpecSchema.safeParse(minimal({ slug: "Bad Slug" })).success).toBe(false);
    expect(AgentSpecSchema.safeParse(minimal({ slug: "-lead" })).success).toBe(false);
    expect(AgentSpecSchema.safeParse(minimal({ slug: "a".repeat(49) })).success).toBe(false);
    expect(AgentSpecSchema.safeParse(minimal({ slug: "a".repeat(48) })).success).toBe(true);
  });

  it("holds the text limits", () => {
    expect(AgentSpecSchema.safeParse(minimal({ name: "n".repeat(65) })).success).toBe(false);
    expect(AgentSpecSchema.safeParse(minimal({ instructions: "i".repeat(8001) })).success).toBe(
      false,
    );
    expect(AgentSpecSchema.safeParse(minimal({ description: "d".repeat(1025) })).success).toBe(
      false,
    );
    expect(AgentSpecSchema.safeParse(minimal({ instructions: "" })).success).toBe(false);
  });

  it("accepts each knowledge source and trigger kind, and refuses bad ones", () => {
    const spec = parsed({
      knowledge: [
        { kind: "site", url: "https://example.com/help" },
        { kind: "assistant", assistantId: CONNECTOR_ID },
        { kind: "text", title: "Refunds", body: "Refunds within 30 days." },
      ],
      triggers: [
        { kind: "manual" },
        { kind: "schedule", time: "08:30", timezone: "Europe/Paris" },
        { kind: "webhook" },
        { kind: "a2a" },
      ],
      evals: [{ input: "Where is my order?", mustInclude: ["order"], mustNotInclude: [] }],
    });
    expect(spec.knowledge).toHaveLength(3);
    expect(spec.triggers).toHaveLength(4);
    const bad = [
      { knowledge: [{ kind: "site", url: "http://example.com" }] },
      { knowledge: [{ kind: "text", title: "t".repeat(121), body: "b" }] },
      { knowledge: [{ kind: "text", title: "t", body: "b".repeat(20_001) }] },
      { triggers: [{ kind: "schedule", time: "24:00", timezone: "UTC" }] },
      { triggers: [{ kind: "schedule", time: "8:30", timezone: "UTC" }] },
      { triggers: [{ kind: "schedule", time: "08:30", timezone: "Mars/Olympus" }] },
      { triggers: [{ kind: "schedule", time: "08:30", timezone: "+01:00" }] },
      { evals: [{ input: "x".repeat(2001), mustInclude: [], mustNotInclude: [] }] },
      {
        evals: [
          { input: "x", mustInclude: Array.from({ length: 11 }, () => "a"), mustNotInclude: [] },
        ],
      },
      { roles: { main: "critic" } },
      { approvals: { sideEffects: "auto" } },
      { version: 3 },
      { model: { kind: "own", providerId: "anthropic", model: "x" } },
      { memory: { enabled: true, perVisitor: true, global: false, retentionDays: 91 } },
      { workField: { domain: "", scope: "", responsibilities: [] } },
      { share: { public: "yes" } },
    ];
    for (const overrides of bad)
      expect(AgentSpecSchema.safeParse(minimal(overrides)).success, JSON.stringify(overrides)).toBe(
        false,
      );
  });

  it("refuses the same connector or mission twice", () => {
    const crm = { kind: "connector", connectorId: CONNECTOR_ID, name: "crm", tools: ["a"] };
    expect(AgentSpecSchema.safeParse(minimal({ tools: [crm, crm] })).success).toBe(false);
    const goal = { kind: "mission", missionId: "custom-goal" };
    expect(AgentSpecSchema.safeParse(minimal({ tools: [goal, goal] })).success).toBe(false);
    expect(
      AgentSpecSchema.safeParse(minimal({ tools: [{ kind: "web-fetch" }, { kind: "web-fetch" }] }))
        .success,
    ).toBe(false);
  });

  it("only lets an agent start missions that can run as a child", () => {
    expect(
      AgentSpecSchema.safeParse(minimal({ tools: [{ kind: "mission", missionId: "custom-goal" }] }))
        .success,
    ).toBe(true);
    expect(
      AgentSpecSchema.safeParse(
        minimal({ tools: [{ kind: "mission", missionId: "studio-code-ship" }] }),
      ).success,
    ).toBe(false);
  });
});

describe("agentCapabilities", () => {
  it("maps tools to capabilities", () => {
    expect(agentCapabilities(parsed())).toEqual([CAPABILITIES.artifactWrite]);
    expect(
      agentCapabilities(
        parsed({
          tools: [{ kind: "connector", connectorId: CONNECTOR_ID, name: "crm", tools: ["a"] }],
        }),
      ).sort(),
    ).toEqual(
      [CAPABILITIES.artifactWrite, CAPABILITIES.connectorRead, CAPABILITIES.connectorWrite].sort(),
    );
    expect(agentCapabilities(parsed({ tools: [{ kind: "web-fetch" }] })).sort()).toEqual(
      [CAPABILITIES.artifactWrite, CAPABILITIES.webFetch].sort(),
    );
    expect(
      agentCapabilities(parsed({ tools: [{ kind: "mission", missionId: "custom-goal" }] })).sort(),
    ).toEqual([CAPABILITIES.artifactWrite, CAPABILITIES.runChild].sort());
    expect(CAPABILITIES.runChild).toBe("run.child");
  });
});

describe("agentSpecHash", () => {
  it("hash is stable across key order", () => {
    const spec = parsed({
      tools: [{ kind: "web-fetch" }],
      triggers: [{ kind: "schedule", time: "08:30", timezone: "UTC" }],
    });
    const reordered = Object.fromEntries(Object.entries(spec).reverse()) as AgentSpec;
    const deep = {
      ...reordered,
      triggers: [{ timezone: "UTC", time: "08:30", kind: "schedule" as const }],
    } as AgentSpec;
    expect(agentSpecHash(reordered)).toBe(agentSpecHash(spec));
    expect(agentSpecHash(deep)).toBe(agentSpecHash(spec));
    expect(agentSpecHash(spec)).toMatch(/^[0-9a-f]{64}$/);
    expect(agentSpecHash(parsed({ name: "Other" }))).not.toBe(agentSpecHash(spec));
  });
});
