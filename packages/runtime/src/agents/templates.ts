import { AGENT_SPEC_LIMITS, AgentSpecSchema, type AgentSpec, type AgentToolRef } from "./spec";

export interface AgentTemplateConnector {
  connectorId: string;
  name: string;
  tools: string[];
}

export interface AgentTemplateInput {
  name: string;
  url?: string;
  connector?: AgentTemplateConnector;
}

export interface AgentTemplate {
  id: string;
  title: string;
  description: string;
  build(input: AgentTemplateInput): AgentSpec;
}

export const SITE_URL_REQUIRED = "A website address is needed for this template.";

export function agentSlugFrom(name: string): string {
  const slug = name
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+/, "")
    .slice(0, 48)
    .replace(/-+$/, "");
  return slug === "" ? "agent" : slug;
}

function connectorTools(input: AgentTemplateInput): AgentToolRef[] {
  return input.connector === undefined ? [] : [{ kind: "connector", ...input.connector }];
}

function spec(
  input: AgentTemplateInput,
  fields: Pick<AgentSpec, "description" | "instructions" | "tools" | "knowledge">,
): AgentSpec {
  return AgentSpecSchema.parse({
    name: input.name.trim().slice(0, AGENT_SPEC_LIMITS.nameChars),
    slug: agentSlugFrom(input.name),
    roles: { main: "worker" },
    triggers: [{ kind: "manual" }],
    evals: [],
    approvals: { sideEffects: "ask" },
    version: 1,
    ...fields,
  });
}

export const AGENT_TEMPLATES: readonly AgentTemplate[] = [
  {
    id: "site-assistant",
    title: "Website assistant",
    description:
      "Answers visitors' questions from one website, with a citation for every answer. Its first run indexes the site with Build-an-Agent; until then it only knows the address.",
    build(input) {
      if (input.url === undefined) throw new Error(SITE_URL_REQUIRED);
      return spec(input, {
        description: `Answers questions from ${input.url}, with citations.`,
        instructions:
          "Answer only from the website's passages and cite each passage you use. If the website does not answer the question, say so and suggest contacting the company. Never guess prices, dates or policies.",
        tools: [],
        knowledge: [{ kind: "site", url: input.url }],
      });
    },
  },
  {
    id: "support-triage",
    title: "Support triage",
    description:
      "Reads new tickets through a connector you choose, sorts them by urgency and says why. It uses connector tools only, and asks before any change.",
    build(input) {
      return spec(input, {
        description: "Sorts support tickets by urgency with a one-line reason each.",
        instructions:
          "Look up the tickets the message is about with the connector tools. For each ticket, give an urgency (urgent, today, this week, later) and one sentence on why, based only on what the ticket says. Do not change any ticket unless the message asks you to.",
        tools: connectorTools(input),
        knowledge: [],
      });
    },
  },
  {
    id: "research-analyst",
    title: "Research analyst",
    description:
      "Reads public web pages to answer a question, and can start a full Custom goal research run when the question needs one. Starting a run asks for approval first.",
    build(input) {
      return spec(input, {
        description: "Answers research questions from public web pages.",
        instructions:
          "Answer the question from public web pages you fetch, and name the page each fact comes from. When the question needs a full research brief, start a Custom goal run and say where its results will appear.",
        tools: [{ kind: "web-fetch" }, { kind: "mission", missionId: "custom-goal" }],
        knowledge: [],
      });
    },
  },
  {
    id: "crm-follow-up",
    title: "CRM follow-up",
    description:
      "Finds the contacts a message is about in your CRM connector and drafts or records follow-ups. Every write to the CRM waits for your approval.",
    build(input) {
      return spec(input, {
        description: "Drafts and records CRM follow-ups after your approval.",
        instructions:
          "Find the contacts the message is about with the CRM tools. Draft a short follow-up for each one. Record a note or task in the CRM only when the message asks for it; each write waits for a human approval.",
        tools: connectorTools(input),
        knowledge: [],
      });
    },
  },
  {
    id: "blank",
    title: "Blank agent",
    description: "Starts empty: write the instructions, then add the tools and knowledge it needs.",
    build(input) {
      return spec(input, {
        description: "",
        instructions:
          "Answer the message helpfully and briefly. Say so plainly when you do not know something.",
        tools: [],
        knowledge: [],
      });
    },
  },
];

export function agentTemplate(id: string): AgentTemplate | undefined {
  return AGENT_TEMPLATES.find((template) => template.id === id);
}

export function withAssistantKnowledge(spec: AgentSpec, assistantId: string): AgentSpec {
  if (
    spec.knowledge.some(
      (source) => source.kind === "assistant" && source.assistantId === assistantId,
    )
  )
    return spec;
  if (spec.knowledge.length >= AGENT_SPEC_LIMITS.knowledge)
    throw new Error(
      `This agent already has ${String(AGENT_SPEC_LIMITS.knowledge)} knowledge sources. Remove one to add the website assistant.`,
    );
  return AgentSpecSchema.parse({
    ...spec,
    knowledge: [...spec.knowledge, { kind: "assistant", assistantId }],
  });
}
