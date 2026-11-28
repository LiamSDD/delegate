import { canonicalJson, sha256Text } from "../tools/approvals";
import { type AgentSpec } from "./spec";

export function agentSpecHash(spec: AgentSpec): string {
  return sha256Text(canonicalJson(spec));
}
