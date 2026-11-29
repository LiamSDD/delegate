import { AGENT_TEMPLATES, agentTemplate } from "@delegate/runtime";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { handleCreateAgent, handleRunAgent, type InteropSwitch } from "@/server/agents/api";
import { handleRunEvents } from "@/server/api";
import { type AppDatabase, createPgliteAppDatabase } from "@/server/db";
import { createBackground, TEST_ORIGIN, testApiDeps } from "@/server/v1/testing";

import { AgentBuilder } from "./agent-builder";
import { type ChatProgress, runTestChat, savedNotice } from "./client";
import { KnowledgeEditor } from "./knowledge-editor";
import { BUILDER_COPY, checkSpec } from "./draft";
import { ToolPicker } from "./tool-picker";
import { TriggerEditor } from "./trigger-editor";

const ON: InteropSwitch = { env: { DELEGATE_INTEROP: "1", NODE_ENV: "test" } };

function markup(node: Parameters<typeof renderToString>[0]): string {
  return renderToString(node)
    .replace(/<!-- -->/g, "")
    .replace(/&#x27;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&");
}

function siteAssistant() {
  const template = agentTemplate("site-assistant");
  if (template === undefined) throw new Error("site-assistant template missing");
  return template.build({ name: "Acme helper", url: "https://acme.example" });
}

let app: AppDatabase;
const background = createBackground();

beforeAll(async () => {
  app = await createPgliteAppDatabase();
});

afterAll(async () => {
  await background.stop();
  await app.close();
});

describe("agent builder", () => {
  it('shows "Add a connector first" in the tool picker when the workspace has none', () => {
    const html = markup(
      createElement(ToolPicker, { tools: [], connectors: [], onChange: () => undefined }),
    );
    expect(html).toContain("Add a connector first");
    expect(html).toContain('href="/settings/connections"');
    expect(html).toContain("Read public web pages");
  });

  it("lists a connector's tools and leaves withheld ones out", () => {
    const html = markup(
      createElement(ToolPicker, {
        tools: [],
        connectors: [
          {
            id: "6a7b8c9d-0e1f-4a2b-8c3d-4e5f6a7b8c9d",
            name: "crm",
            tools: [
              { name: "find_contact", readOnly: true, withheld: false },
              { name: "add_note", readOnly: false, withheld: false },
              { name: "drop_table", readOnly: false, withheld: true },
            ],
          },
        ],
        onChange: () => undefined,
      }),
    );
    expect(html).not.toContain("Add a connector first");
    expect(html).toContain("find_contact");
    expect(html).toContain("add_note");
    expect(html).toContain("asks before it runs");
    expect(html).not.toContain("drop_table");
  });

  it("test chat starts a run and streams the reply", async () => {
    const deps = { api: testApiDeps(app, background), ...ON };
    const created = await handleCreateAgent(
      new Request(`${TEST_ORIGIN}/api/agents`, {
        method: "POST",
        headers: {
          origin: TEST_ORIGIN,
          host: new URL(TEST_ORIGIN).host,
          "content-type": "application/json",
        },
        body: JSON.stringify({ spec: siteAssistant() }),
      }),
      deps,
    );
    expect(created.status).toBe(201);
    const cookie = (created.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
    const { id } = (await created.json()) as { id: string };
    const browserFetch: typeof fetch = async (input, init) => {
      const url = new URL(
        typeof input === "string" ? input : input instanceof URL ? input.href : input.url,
        TEST_ORIGIN,
      );
      const request = new Request(url, {
        ...init,
        headers: {
          ...Object.fromEntries(new Headers(init?.headers).entries()),
          cookie,
          origin: TEST_ORIGIN,
          host: url.host,
        },
      });
      const run = /^\/api\/agents\/([^/]+)\/runs$/.exec(url.pathname);
      if (run !== null) return handleRunAgent(request, run[1] ?? "", deps);
      const events = /^\/api\/runs\/([^/]+)\/events$/.exec(url.pathname);
      if (events !== null) {
        await background.settle();
        return handleRunEvents(request, events[1] ?? "", deps.api);
      }
      return new Response(null, { status: 404 });
    };
    const seen: ChatProgress[] = [];
    for await (const progress of runTestChat(browserFetch, id, "What does Acme sell?"))
      seen.push(progress);
    expect(seen[0]).toMatchObject({ kind: "started" });
    expect(seen.some((progress) => progress.kind === "working")).toBe(true);
    const reply = seen.find((progress) => progress.kind === "reply");
    expect(reply).toBeDefined();
    expect(reply?.kind === "reply" ? reply.text : "").toContain("What does Acme sell?");
    expect(seen.at(-1)).toMatchObject({ kind: "done" });
  });

  it("says whether a save started, reused or deferred the website index run", () => {
    const run = "3f2a1b0c-9d8e-4f7a-8b6c-5d4e3f2a1b0c";
    expect(savedNotice({ id: run, version: 3, indexRunId: null, indexDeferred: false })).toBe(
      "Saved as version 3.",
    );
    expect(savedNotice({ id: run, version: 3, indexRunId: run, indexDeferred: false })).toBe(
      "Saved as version 3. Indexing the website in run 3f2a1b0c; the agent cites it once that run finishes.",
    );
    expect(savedNotice({ id: run, version: 3, indexRunId: null, indexDeferred: true })).toBe(
      "Saved as version 3. Indexing the website has not started yet; save again in a minute to start it.",
    );
    const html = renderToString(
      createElement(KnowledgeEditor, {
        knowledge: [{ kind: "site", url: "https://acme.example" }],
        onChange: () => undefined,
      }),
    );
    expect(html).not.toContain("Its first save");
    expect(html).toContain("Saving starts a Build-an-Agent run that indexes it");
  });

  it("says schedule and webhook triggers do not start runs while triggers are off", () => {
    const off = markup(
      createElement(TriggerEditor, {
        triggers: [{ kind: "manual" }, { kind: "webhook" }],
        onChange: () => undefined,
        available: false,
      }),
    );
    expect(off).toContain(
      "Schedule and webhook triggers are saved with the agent but do not start runs on this deployment yet.",
    );
    const on = markup(
      createElement(TriggerEditor, {
        triggers: [{ kind: "manual" }, { kind: "webhook" }],
        onChange: () => undefined,
      }),
    );
    expect(on).not.toContain("do not start runs on this deployment yet");
  });

  it("says a schedule runs once a day on Vercel Hobby", () => {
    const html = markup(
      createElement(TriggerEditor, {
        triggers: [
          { kind: "manual" },
          { kind: "schedule", time: "08:30", timezone: "Europe/Paris" },
        ],
        onChange: () => undefined,
      }),
    );
    expect(html).toContain(
      "Runs once a day at the time you choose. Delegate queues each run for that minute; if the queue is unavailable, the run starts at the next daily sweep instead.",
    );
    expect(BUILDER_COPY.schedule).toBe(
      "Runs once a day at the time you choose. Delegate queues each run for that minute; if the queue is unavailable, the run starts at the next daily sweep instead.",
    );
  });

  it("save is disabled while the spec does not parse", () => {
    const blank = markup(createElement(AgentBuilder, { connectors: [] }));
    expect(blank).toMatch(/<button[^>]*disabled=""[^>]*>Save agent<\/button>/);
    const ready = markup(
      createElement(AgentBuilder, {
        connectors: [],
        initial: { spec: siteAssistant(), agentId: null, version: null },
      }),
    );
    expect(ready).toMatch(/<button[^>]*>Save agent<\/button>/);
    expect(ready).not.toMatch(/<button[^>]*disabled=""[^>]*>Save agent<\/button>/);
    for (const template of AGENT_TEMPLATES) expect(blank).toContain(template.title);
  });

  it("offers a trigger token on a saved agent with a webhook trigger, never before saving", () => {
    const withHook = {
      ...siteAssistant(),
      triggers: [{ kind: "manual" as const }, { kind: "webhook" as const }],
    };
    const saved = markup(
      createElement(AgentBuilder, {
        connectors: [],
        triggersEnabled: true,
        initial: { spec: withHook, agentId: "5d6e7f80-9a1b-4c2d-8e3f-4a5b6c7d8e9f", version: 2 },
      }),
    );
    expect(saved).toContain("Create trigger token");
    expect(saved).not.toContain("dlgtr_");
    const unsaved = markup(
      createElement(AgentBuilder, {
        connectors: [],
        triggersEnabled: true,
        initial: { spec: withHook, agentId: null, version: null },
      }),
    );
    expect(unsaved).not.toContain("Create trigger token");
  });

  it("names each invalid field with its own message", () => {
    const checked = checkSpec({
      ...siteAssistant(),
      name: "",
      slug: "Bad Slug",
      triggers: [{ kind: "schedule", time: "25:00", timezone: "Europe/Paris" }],
    });
    expect(checked.ok).toBe(false);
    if (checked.ok) return;
    expect(Object.keys(checked.errors).sort()).toEqual(["name", "slug", "triggers.0.time"]);
    expect(checked.errors.slug).toBe("Use lowercase letters, digits and hyphens.");
    expect(checked.errors["triggers.0.time"]).toBe("Use a 24-hour time such as 08:30.");
  });
});
