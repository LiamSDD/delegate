import { CAPABILITIES, customAgentGrant } from "@delegate/policy";

import { type AgentSpec } from "../../agents/spec";
import { type PlanStep } from "../../events";

export const CUSTOM_AGENT_STEP_ID = "reply";

export const CUSTOM_AGENT_CAPABILITIES = [
  CAPABILITIES.artifactWrite,
  CAPABILITIES.webFetch,
  CAPABILITIES.connectorRead,
  CAPABILITIES.connectorWrite,
  CAPABILITIES.runChild,
] as const;

export const CUSTOM_AGENT_LIMITS = {
  maxIterations: 8,
  maxToolCalls: 8,
  maxTokens: 1_500,
  sourceChars: 2_400,
  citations: 20,
  ownKnowledge: 6,
  scopeTokens: 200,
} as const;

export function customAgentPlan(spec: AgentSpec): PlanStep[] {
  return [
    {
      id: CUSTOM_AGENT_STEP_ID,
      role: "analyst",
      objective: `Answer the message as ${spec.name}, with its instructions, knowledge and tools.`,
      inputs: [],
      capabilities: customAgentGrant(spec),
      acceptance: [
        "Uses only the tools the agent lists",
        "Cites knowledge passages it relies on",
        "Side effects wait for approval or are denied, as the agent says",
      ],
      budgetShare: 1,
    },
  ];
}
