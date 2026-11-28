import { describe, expect, it } from "vitest";

import {
  AGENT_TOOL_CAPABILITIES,
  agentToolCapabilities,
  customAgentPolicy,
  type AgentPolicySpec,
} from "./custom-agent";
import {
  CAPABILITIES,
  defaultPolicy,
  ownerDefaultPolicy,
  SIDE_EFFECT_CAPABILITIES,
  withConnectorAccess,
} from "./defaults";
import { evaluate } from "./engine";
import { type PolicyContext } from "./types";

function spec(
  tools: AgentPolicySpec["tools"],
  sideEffects: AgentPolicySpec["approvals"]["sideEffects"] = "ask",
): AgentPolicySpec {
  return { name: "Support triage", slug: "support-triage", tools, approvals: { sideEffects } };
}

const all: AgentPolicySpec["tools"] = [
  { kind: "connector" },
  { kind: "web-fetch" },
  { kind: "mission" },
];

function call(capability: string, overrides: Partial<PolicyContext> = {}): PolicyContext {
  return {
    workspaceId: "ws_1",
    runId: "run_1",
    stepId: "reply",
    actor: { type: "agent", id: "agent" },
    tool: "tool",
    capability,
    grantedCapabilities: [capability],
    argsSummary: "",
    dataClassification: "public",
    provider: { id: "nvidia", terms: "public-demo-ok" },
    estimatedCostMicroUsd: 0,
    spentRunMicroUsd: 0,
    spentDayMicroUsd: 0,
    ...overrides,
  };
}

const decide = (policy: ReturnType<typeof customAgentPolicy>, context: PolicyContext) =>
  evaluate([policy], context).decision;

describe("customAgentPolicy", () => {
  it("denies web.fetch when the spec has no web-fetch tool", () => {
    const policy = customAgentPolicy(spec([{ kind: "connector" }]), defaultPolicy);
    expect(decide(policy, call(CAPABILITIES.webFetch, { targetDomain: "example.com" }))).toBe(
      "deny",
    );
    const fetching = customAgentPolicy(spec([{ kind: "web-fetch" }]), defaultPolicy);
    expect(decide(fetching, call(CAPABILITIES.webFetch, { targetDomain: "example.com" }))).toBe(
      "allow",
    );
    expect(decide(fetching, call(CAPABILITIES.webFetch, { targetDomain: "169.254.169.254" }))).toBe(
      "deny",
    );
  });

  it("allows exactly the spec's capabilities", () => {
    const policy = customAgentPolicy(spec([]), defaultPolicy);
    expect(decide(policy, call(CAPABILITIES.artifactWrite))).toBe("allow");
    for (const capability of Object.values(CAPABILITIES).filter(
      (entry) => entry !== CAPABILITIES.artifactWrite,
    ))
      expect(decide(policy, call(capability, { targetDomain: "example.com" })), capability).toBe(
        "deny",
      );
  });

  it("asks before every side effect when sideEffects is ask", () => {
    const policy = customAgentPolicy(spec(all), defaultPolicy);
    const hosts = withConnectorAccess(policy, ["mcp.crm.example"], { capabilities: false });
    expect(
      decide(hosts, call(CAPABILITIES.connectorWrite, { targetDomain: "mcp.crm.example" })),
    ).toBe("require_approval");
    expect(
      decide(hosts, call(CAPABILITIES.connectorRead, { targetDomain: "mcp.crm.example" })),
    ).toBe("allow");
    expect(decide(policy, call(CAPABILITIES.runChild))).toBe("require_approval");
    expect(SIDE_EFFECT_CAPABILITIES).toContain(CAPABILITIES.runChild);
  });

  it("deny mode blocks connector.write", () => {
    const policy = customAgentPolicy(spec(all, "deny"), defaultPolicy);
    const hosts = withConnectorAccess(policy, ["mcp.crm.example"], { capabilities: false });
    expect(
      decide(hosts, call(CAPABILITIES.connectorWrite, { targetDomain: "mcp.crm.example" })),
    ).toBe("deny");
    expect(decide(hosts, call(CAPABILITIES.runChild))).toBe("deny");
    expect(
      decide(hosts, call(CAPABILITIES.connectorRead, { targetDomain: "mcp.crm.example" })),
    ).toBe("allow");
    expect(decide(hosts, call(CAPABILITIES.connectorRead, { targetDomain: "evil.example" }))).toBe(
      "deny",
    );
  });

  it("keeps zero-spend and the public-demo providers of the base policy", () => {
    const policy = customAgentPolicy(spec(all), defaultPolicy);
    const kept = policy.rules.map((rule) => rule.id);
    expect(kept).toEqual(expect.arrayContaining(["zero-spend", "public-demo-providers"]));
    expect(decide(policy, call(CAPABILITIES.artifactWrite, { estimatedCostMicroUsd: 1 }))).toBe(
      "deny",
    );
    expect(
      decide(
        policy,
        call(CAPABILITIES.artifactWrite, { provider: { id: "trial", terms: "evaluation-only" } }),
      ),
    ).toBe("deny");
    const owner = customAgentPolicy(spec(all), ownerDefaultPolicy);
    expect(owner.rules.map((rule) => rule.id)).toContain("owner-spend-cap");
    expect(owner.rules.map((rule) => rule.id)).not.toContain("zero-spend");
  });

  it("is not widened by connector access unless asked to", () => {
    const policy = customAgentPolicy(spec([]), defaultPolicy);
    const fixed = withConnectorAccess(policy, ["mcp.crm.example"], { capabilities: false });
    expect(
      decide(fixed, call(CAPABILITIES.connectorRead, { targetDomain: "mcp.crm.example" })),
    ).toBe("deny");
    const widened = withConnectorAccess(defaultPolicy, ["mcp.crm.example"]);
    expect(
      decide(widened, call(CAPABILITIES.connectorRead, { targetDomain: "mcp.crm.example" })),
    ).toBe("allow");
  });
});

describe("agentToolCapabilities", () => {
  it("maps each tool kind once and always writes artifacts", () => {
    expect(agentToolCapabilities([])).toEqual([CAPABILITIES.artifactWrite]);
    expect(agentToolCapabilities(all).sort()).toEqual(
      [
        CAPABILITIES.artifactWrite,
        CAPABILITIES.connectorRead,
        CAPABILITIES.connectorWrite,
        CAPABILITIES.webFetch,
        CAPABILITIES.runChild,
      ].sort(),
    );
    expect(Object.keys(AGENT_TOOL_CAPABILITIES).sort()).toEqual(
      ["connector", "mission", "web-fetch"].sort(),
    );
  });
});
