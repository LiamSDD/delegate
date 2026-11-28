import { CAPABILITIES } from "@delegate/policy";
import { describe, expect, it } from "vitest";

import { agentCapabilities, AgentSpecSchema } from "./spec";
import { AGENT_TEMPLATES, agentSlugFrom, agentTemplate, withAssistantKnowledge } from "./templates";

const CONNECTOR = {
  connectorId: "7c9e6679-7425-40de-944b-e07fc1f90ae7",
  name: "crm",
  tools: ["find_contact", "add_note"],
};
const ASSISTANT_ID = "16fd2706-8baf-433b-82eb-8c7fada847da";

describe("agent templates", () => {
  it("offers the five templates, Build-an-Agent's site assistant first", () => {
    expect(AGENT_TEMPLATES.map((template) => template.id)).toEqual([
      "site-assistant",
      "support-triage",
      "research-analyst",
      "crm-follow-up",
      "blank",
    ]);
    for (const template of AGENT_TEMPLATES) {
      expect(template.title.length, template.id).toBeGreaterThan(0);
      expect(template.description.length, template.id).toBeGreaterThan(20);
    }
  });

  it("every template builds a spec that parses", () => {
    for (const template of AGENT_TEMPLATES)
      for (const connector of [undefined, CONNECTOR]) {
        const spec = template.build({
          name: "Acme helper",
          url: "https://acme.example/help",
          ...(connector === undefined ? {} : { connector }),
        });
        expect(AgentSpecSchema.parse(spec), template.id).toEqual(spec);
        expect(spec.name).toBe("Acme helper");
        expect(spec.slug).toBe("acme-helper");
      }
  });

  it("site-assistant needs a url", () => {
    const site = agentTemplate("site-assistant");
    expect(() => site?.build({ name: "Help" })).toThrow(
      "A website address is needed for this template.",
    );
    expect(site?.build({ name: "Help", url: "https://acme.example" }).knowledge).toEqual([
      { kind: "site", url: "https://acme.example" },
    ]);
  });

  it("gives each template the tools its description promises", () => {
    const build = (id: string) =>
      agentTemplate(id)?.build({ name: "A", url: "https://acme.example", connector: CONNECTOR });
    expect(build("support-triage")?.tools.map((tool) => tool.kind)).toEqual(["connector"]);
    expect(build("research-analyst")?.tools).toEqual([
      { kind: "web-fetch" },
      { kind: "mission", missionId: "custom-goal" },
    ]);
    expect(build("crm-follow-up")?.tools).toEqual([{ kind: "connector", ...CONNECTOR }]);
    expect(build("crm-follow-up")?.approvals.sideEffects).toBe("ask");
    expect(build("blank")?.tools).toEqual([]);
    expect(build("site-assistant")?.tools).toEqual([]);
    expect(agentTemplate("support-triage")?.build({ name: "A" }).tools).toEqual([]);
  });

  it("templates never grant connector.write without ask", () => {
    for (const template of AGENT_TEMPLATES) {
      const spec = template.build({ name: "A", url: "https://acme.example", connector: CONNECTOR });
      if (agentCapabilities(spec).includes(CAPABILITIES.connectorWrite))
        expect(spec.approvals.sideEffects, template.id).toBe("ask");
      if (agentCapabilities(spec).includes(CAPABILITIES.runChild))
        expect(spec.approvals.sideEffects, template.id).toBe("ask");
    }
  });

  it("makes a slug from any name", () => {
    expect(agentSlugFrom("Acme Help Desk!")).toBe("acme-help-desk");
    expect(agentSlugFrom("  Équipe   ventes  ")).toBe("equipe-ventes");
    expect(agentSlugFrom("???")).toBe("agent");
    expect(agentSlugFrom("x".repeat(80))).toHaveLength(48);
    expect(agentSlugFrom(`${"a".repeat(47)}-b`)).toBe("a".repeat(47));
  });
});

describe("withAssistantKnowledge", () => {
  it("adds the assistant Build-an-Agent built, once", () => {
    const spec = agentTemplate("site-assistant")?.build({
      name: "Help",
      url: "https://acme.example",
    });
    if (spec === undefined) throw new Error("no template");
    const linked = withAssistantKnowledge(spec, ASSISTANT_ID);
    expect(linked.knowledge).toEqual([
      { kind: "site", url: "https://acme.example" },
      { kind: "assistant", assistantId: ASSISTANT_ID },
    ]);
    expect(withAssistantKnowledge(linked, ASSISTANT_ID)).toEqual(linked);
    expect(AgentSpecSchema.parse(linked)).toEqual(linked);
  });

  it("refuses when the agent already has six knowledge sources", () => {
    const spec = AgentSpecSchema.parse({
      ...agentTemplate("blank")?.build({ name: "Full" }),
      knowledge: Array.from({ length: 6 }, (_, index) => ({
        kind: "text",
        title: `Note ${String(index)}`,
        body: "Body",
      })),
    });
    expect(() => withAssistantKnowledge(spec, ASSISTANT_ID)).toThrow(
      "This agent already has 6 knowledge sources. Remove one to add the website assistant.",
    );
  });
});
