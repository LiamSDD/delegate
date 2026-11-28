import {
  AGENT_REPLY_KIND,
  foldRun,
  parseRunEvent,
  type RunEvent,
  type RunEventDraft,
} from "@delegate/runtime";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { AgentReplyPanel } from "./agent-reply-panel";
import { missionPanel } from "./panels/registry";

const RUN = "00000000-0000-4000-8000-0000000000a1";
const AGENT = "00000000-0000-4000-8000-0000000000a2";
const AT = "2026-11-28T10:00:00.000Z";

function log(drafts: Omit<RunEventDraft, "runId">[]): RunEvent[] {
  return drafts.map((draft, index) =>
    parseRunEvent({ ...draft, runId: RUN, seq: index + 1, at: AT }),
  );
}

const created: Omit<RunEventDraft, "runId"> = {
  type: "run.created",
  payload: {
    workspaceId: "w",
    missionId: "custom-agent",
    input: {
      agentId: AGENT,
      specHash: "a".repeat(64),
      message: "Which plans include SSO?",
      spec: {
        name: "Plans helper",
        slug: "plans-helper",
        instructions: "Answer from the pricing page only.",
        roles: { main: "worker" },
        tools: [],
        knowledge: [],
        triggers: [{ kind: "manual" }],
        evals: [],
        approvals: { sideEffects: "ask" },
      },
    },
    actor: { type: "guest", id: "g" },
    budget: { maxTokens: 1, maxMicroUsd: 0 },
  },
};

function replied(content: unknown): Omit<RunEventDraft, "runId"> {
  return {
    type: "artifact.created",
    payload: {
      artifactId: `${RUN}_agent_reply`,
      kind: AGENT_REPLY_KIND,
      title: "Plans helper reply",
      version: 1,
      content,
    },
  };
}

const reply = {
  text: "SSO is part of the Business and Enterprise plans [1].",
  citations: [
    { url: "https://acme.example/pricing", title: "Acme pricing" },
    { url: "javascript:alert(1)", title: "Not a link" },
  ],
  toolCalls: [
    { tool: "http.get", ok: true },
    { tool: "slack.post", ok: false },
  ],
};

describe("custom-agent run panel", () => {
  it("is registered with a Reply tab that has a deliverable once the reply exists", () => {
    const panel = missionPanel("custom-agent");
    expect(panel).toBeDefined();
    const before = foldRun(log([created]));
    const after = foldRun(log([created, replied(reply)]));
    expect(panel?.tabLabel(after)).toBe("Reply");
    expect(panel?.hasDeliverable(before)).toBe(false);
    expect(panel?.hasDeliverable(after)).toBe(true);
  });

  it("renders a completed run's message, reply text, citations and tool calls", () => {
    const events = log([
      created,
      replied(reply),
      { type: "run.completed", payload: { summary: reply.text } },
    ]);
    const html = renderToString(
      createElement(AgentReplyPanel, {
        runId: RUN,
        events,
        state: foldRun(events),
        running: false,
      }),
    );
    expect(html).toContain("Which plans include SSO?");
    expect(html).toContain("SSO is part of the Business and Enterprise plans [1].");
    expect(html).toContain('href="https://acme.example/pricing"');
    expect(html).toContain("Acme pricing");
    expect(html).not.toContain('href="javascript:');
    expect(html).toContain("Not a link");
    expect(html).toContain("http.get");
    expect(html).toContain("slack.post");
    expect(html).not.toContain("produced no brief");
  });

  it("says when the agent is still working, when no reply came and when the reply is malformed", () => {
    const working = log([created]);
    expect(
      renderToString(
        createElement(AgentReplyPanel, {
          runId: RUN,
          events: working,
          state: foldRun(working),
          running: true,
        }),
      ),
    ).toContain("The reply appears here");
    const failed = log([
      created,
      {
        type: "run.failed",
        payload: { error: { code: "empty_reply", message: "The agent did not produce a reply." } },
      },
    ]);
    expect(
      renderToString(
        createElement(AgentReplyPanel, {
          runId: RUN,
          events: failed,
          state: foldRun(failed),
          running: false,
        }),
      ),
    ).toContain("This run produced no reply.");
    const malformed = log([created, replied({ text: "" })]);
    expect(
      renderToString(
        createElement(AgentReplyPanel, {
          runId: RUN,
          events: malformed,
          state: foldRun(malformed),
          running: false,
        }),
      ),
    ).toContain("did not match the expected schema");
  });
});
