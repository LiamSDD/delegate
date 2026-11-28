import { CAPABILITIES, SIDE_EFFECT_CAPABILITIES, type Capability } from "./defaults";
import { PolicySchema, type Policy } from "./types";

export const AGENT_TOOL_CAPABILITIES = {
  connector: [CAPABILITIES.connectorRead, CAPABILITIES.connectorWrite],
  mission: [CAPABILITIES.runChild],
  "web-fetch": [CAPABILITIES.webFetch],
} as const satisfies Record<string, readonly Capability[]>;

export type AgentToolKind = keyof typeof AGENT_TOOL_CAPABILITIES;

export interface AgentPolicySpec {
  name: string;
  slug: string;
  tools: readonly { kind: AgentToolKind }[];
  approvals: { sideEffects: "ask" | "deny" };
}

export function agentToolCapabilities(tools: readonly { kind: AgentToolKind }[]): Capability[] {
  return [
    ...new Set<Capability>([
      CAPABILITIES.artifactWrite,
      ...tools.flatMap((tool) => AGENT_TOOL_CAPABILITIES[tool.kind]),
    ]),
  ];
}

export function customAgentGrant(spec: AgentPolicySpec): Capability[] {
  const capabilities = agentToolCapabilities(spec.tools);
  return spec.approvals.sideEffects === "ask"
    ? capabilities
    : capabilities.filter((capability) => !SIDE_EFFECT_CAPABILITIES.includes(capability));
}

export function customAgentPolicy(spec: AgentPolicySpec, base: Policy): Policy {
  const capabilities = customAgentGrant(spec);
  const sideEffects =
    spec.approvals.sideEffects === "ask"
      ? "Side effects (connector writes, child missions) always wait for a human approval."
      : "Side effects (connector writes, child missions) are denied.";
  return PolicySchema.parse({
    id: `custom-agent:${spec.slug}`,
    name: `Saved agent ${spec.name}`,
    description: `A saved agent may use only the tools its spec lists: ${capabilities.join(", ")}. ${sideEffects} Spend, provider and data rules come from ${base.id}.`,
    rules: [
      { id: "agent-capabilities", kind: "capability_allowlist", capabilities },
      {
        id: "agent-egress",
        kind: "egress_allowlist",
        capabilities: capabilities.filter((capability) => capability === CAPABILITIES.webFetch),
        domains: ["*"],
      },
      ...base.rules.filter(
        (rule) => rule.kind !== "capability_allowlist" && rule.kind !== "egress_allowlist",
      ),
    ],
  });
}
