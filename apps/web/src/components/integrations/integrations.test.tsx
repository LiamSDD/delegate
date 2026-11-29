import { DELEGATE_TOKEN_PLACEHOLDER, EXPORTER_IDS } from "@delegate/interop/export";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { phoneWidthProblems } from "@/components/control/phone-markup";
import { INTEROP } from "@/flags";
import { visibleSettingsPages } from "@/components/settings/settings-frame";
import { exportContext } from "@/lib/integrations/export-context";
import {
  exportDownloads,
  INTEGRATION_METHODS,
  INTEGRATIONS,
  integrationValues,
  METHOD_LABELS,
  unconfirmedNote,
} from "@/lib/integrations/catalogue";

import { IntegrationSheet } from "./integration-sheet";
import { IntegrationsGrid } from "./integrations-grid";

const ORIGIN = "https://delegate.example";
const ALL_ON = {
  a2a: true,
  exports: true,
  openapiLegacy: true,
  standardWebhooks: true,
  gohighlevel: true,
  mcpOAuth: true,
  mcp2026: true,
  mcpTasks: true,
  agentBuilder: true,
  agentTriggers: true,
  integrationsPage: true,
  agentStudio: true,
  agentEmbed: true,
};

function markup(node: Parameters<typeof renderToString>[0]): string {
  return renderToString(node)
    .replace(/<!-- -->/g, "")
    .replace(/&#x27;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">");
}

function entry(id: string) {
  const found = INTEGRATIONS.find((integration) => integration.id === id);
  if (found === undefined) throw new Error(`no ${id} entry`);
  return found;
}

describe("integrations catalogue", () => {
  it("every catalogue entry has a method and a docUrl", () => {
    const ids = new Set<string>();
    for (const integration of INTEGRATIONS) {
      expect(INTEGRATION_METHODS, integration.id).toContain(integration.method);
      expect(new URL(integration.docUrl).protocol, integration.id).toBe("https:");
      expect(integration.steps.length, integration.id).toBeGreaterThan(0);
      expect(ids.has(integration.id), integration.id).toBe(false);
      ids.add(integration.id);
      if (integration.artifact !== undefined) expect(EXPORTER_IDS).toContain(integration.artifact);
      if (integration.method === "export")
        expect(integration.artifact, integration.id).toBeDefined();
    }
  });

  it("the page lists 35 or more builders, including every row of the survey", () => {
    expect(INTEGRATIONS.length).toBeGreaterThanOrEqual(35);
    const names = INTEGRATIONS.map((integration) => integration.name).join(" | ");
    for (const name of [
      "OpenClaw",
      "Hermes",
      "n8n",
      "GoHighLevel",
      "Zapier",
      "Make",
      "Pipedream",
      "Activepieces",
      "OpenAI Agents SDK",
      "Claude Code",
      "Codex",
      "Cursor",
      "Google ADK",
      "AWS Bedrock AgentCore",
      "Copilot Studio",
      "Azure AI Foundry",
      "Power Automate",
      "LangGraph",
      "CrewAI",
      "AutoGen",
      "LlamaIndex",
      "Dify",
      "Flowise",
      "Langflow",
      "Botpress",
      "Voiceflow",
      "Relevance AI",
      "Lindy",
      "Gumloop",
      "Stack AI",
      "Vapi",
      "Retell",
      "Agentforce",
      "HubSpot Breeze",
    ])
      expect(names, name).toContain(name);
    const html = markup(
      createElement(IntegrationsGrid, {
        origin: ORIGIN,
        enabled: ALL_ON,
        agents: [],
      }),
    );
    for (const integration of INTEGRATIONS)
      expect(html, integration.id).toContain(integration.name);
  });

  it("download buttons produce files with <DELEGATE_TOKEN>", () => {
    const ctx = exportContext(ORIGIN);
    const withFiles = INTEGRATIONS.filter((integration) => integration.artifact !== undefined);
    expect(withFiles.length).toBeGreaterThanOrEqual(8);
    for (const integration of withFiles) {
      const files = exportDownloads(integration, ctx);
      expect(files.length, integration.id).toBeGreaterThan(0);
      for (const file of files) {
        expect(file.content, `${integration.id} ${file.filename}`).toContain(
          DELEGATE_TOKEN_PLACEHOLDER,
        );
        expect(file.content).not.toMatch(/dlg[a-z]{0,3}_[A-Za-z0-9]/);
        expect(file.filename).toMatch(/^[A-Za-z0-9._-]+$/);
      }
      const html = markup(createElement(IntegrationSheet, { integration, ctx, enabled: ALL_ON }));
      for (const file of files) expect(html, integration.id).toContain(`Download ${file.filename}`);
    }
    expect(exportDownloads(entry("claude-code"), ctx).map((file) => file.filename)).toEqual([
      ".mcp.json",
    ]);
    expect(exportDownloads(entry("openclaw"), ctx).map((file) => file.filename)).toEqual([
      "SKILL.md",
      "api.md",
    ]);
  });

  it("an unconfirmed entry shows the not-yet-confirmed note", () => {
    const unconfirmed = INTEGRATIONS.filter((integration) => !integration.confirmed);
    expect(unconfirmed.length).toBeGreaterThan(0);
    const ctx = exportContext(ORIGIN);
    for (const integration of unconfirmed) {
      const note = unconfirmedNote(integration);
      expect(note).toBe(
        `Not yet confirmed: uses ${METHOD_LABELS[integration.method]}, check their docs`,
      );
      expect(
        markup(createElement(IntegrationSheet, { integration, ctx, enabled: ALL_ON })),
      ).toContain(note);
    }
    const confirmed = entry("claude-code");
    expect(unconfirmedNote(confirmed)).toBeNull();
    expect(
      markup(createElement(IntegrationSheet, { integration: confirmed, ctx, enabled: ALL_ON })),
    ).not.toContain("Not yet confirmed");
  });

  it("links to token creation and says when a method is switched off on this deployment", () => {
    const ctx = exportContext(ORIGIN);
    const html = markup(
      createElement(IntegrationSheet, {
        integration: entry("google-adk"),
        ctx,
        enabled: { ...ALL_ON, a2a: false },
      }),
    );
    expect(html).toContain('href="/settings/connections"');
    expect(html).toContain("Create an API token");
    expect(html).toContain("not switched on on this deployment yet");
    const values = integrationValues(entry("google-adk"), ctx);
    expect(values.map((value) => value.value)).toContain(`${ORIGIN}/.well-known/agent-card.json`);
    expect(integrationValues(entry("power-automate"), ctx).map((value) => value.value)).toContain(
      `${ORIGIN}/api/v1/swagger.json`,
    );
    expect(integrationValues(entry("cursor"), ctx).map((value) => value.value)).toContain(
      `${ORIGIN}/api/mcp`,
    );
  });

  it("shows the GoHighLevel workflow action only where the action is switched on", () => {
    const ctx = exportContext(ORIGIN);
    const render = (gohighlevel: boolean) =>
      markup(
        createElement(IntegrationSheet, {
          integration: entry("gohighlevel"),
          ctx,
          enabled: { ...ALL_ON, gohighlevel },
        }),
      );
    const off = render(false);
    expect(off).not.toContain("custom workflow action");
    expect(off).not.toContain("not switched on");
    expect(off).not.toContain("docs/integrations");
    expect(off).toContain('href="/docs/guides/gohighlevel"');
    expect(render(true)).toContain("Marketplace app with Delegate's custom workflow action");
  });

  it("offers a saved agent's own files when one is picked", () => {
    const ctx = exportContext(ORIGIN, {
      slug: "support-bot",
      description: "Answers support questions.",
      spec: { name: "Support bot" },
    });
    const files = exportDownloads(entry("n8n"), ctx);
    expect(files[0]?.content).toContain(`${ORIGIN}/a2a/support-bot`);
  });

  it("fits a phone and appears in the settings list only while the page is switched on", () => {
    const html = renderToString(
      createElement(IntegrationsGrid, {
        origin: ORIGIN,
        enabled: ALL_ON,
        agents: [{ slug: "support-bot", name: "Support bot", description: "" }],
      }),
    );
    expect(phoneWidthProblems(html)).toEqual([]);
    expect(html.replace(/<!-- -->/g, "")).toContain("Saved agent: Support bot");
    expect(
      visibleSettingsPages({ NODE_ENV: "production" }, { ...INTEROP, integrationsPage: false }).map(
        (page) => page.href,
      ),
    ).not.toContain("/settings/integrations");
    expect(visibleSettingsPages({ NODE_ENV: "production" }).map((page) => page.href)).toContain(
      "/settings/integrations",
    );
    expect(
      visibleSettingsPages({ NODE_ENV: "test", DELEGATE_INTEROP: "1" }).map((page) => page.href),
    ).toContain("/settings/integrations");
  });
});
