import { type AgentEvalCase } from "./spec";

export interface AgentCheckGrade {
  passed: boolean;
  missing: string[];
  forbidden: string[];
}

export function normaliseCheckText(text: string): string {
  return text
    .normalize("NFKC")
    .replace(/[‘’‚‛′]/g, "'")
    .replace(/[“”„‟″]/g, '"')
    .replace(/[‐-―−]/g, "-")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

export function gradeAgentCheck(check: AgentEvalCase, reply: string): AgentCheckGrade {
  const text = normaliseCheckText(reply);
  const contains = (phrase: string) => text.includes(normaliseCheckText(phrase));
  const missing = check.mustInclude.filter((phrase) => !contains(phrase));
  const forbidden = check.mustNotInclude.filter(contains);
  return { passed: missing.length === 0 && forbidden.length === 0, missing, forbidden };
}
