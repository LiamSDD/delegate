import {
  STUDIO_COPY,
  type AiFeature,
  type AiGatewayResponse,
  type ProjectView,
  type VersionView,
} from "@delegate/studio";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { aiTestSpec } from "@/server/studio/ai/testing/fixtures";

import { AI_PANEL_COPY, AiPanel, UsageSummary } from "./ai-panel";
import { AiResult } from "./ai-result";
import { answerParts, retryLabel } from "./client";
import {
  describeFeature,
  draftToFeature,
  EMPTY_DRAFT,
  featureIdFor,
  fieldNameFor,
} from "./feature-draft";
import { CreatedKey, keyStatus } from "./keys-section";

const PROJECT_ID = "11111111-1111-4111-8111-111111111111";

function views(): { project: ProjectView; version: VersionView } {
  const project = { project: { id: PROJECT_ID }, activeRun: null } as unknown as ProjectView;
  const version = {
    version: { id: "22222222-2222-4222-8222-000000000002" },
    spec: aiTestSpec(PROJECT_ID),
    preview: { token: ["v1", "body", "mac"].join(".") },
  } as unknown as VersionView;
  return { project, version };
}

function markup(node: Parameters<typeof renderToString>[0]): string {
  return renderToString(node)
    .replace(/<!-- -->/g, "")
    .replace(/&#x27;/g, "'")
    .replace(/&amp;/g, "&");
}

const render = (result: AiGatewayResponse) => markup(createElement(AiResult, { result }));

describe("AiPanel", () => {
  it("shows the designed off state and makes no request when AI is switched off", () => {
    const { project, version } = views();
    const html = markup(createElement(AiPanel, { project, version, enabled: false }));
    expect(html).toContain(AI_PANEL_COPY.off.title);
    expect(html).not.toContain("<form");
  });

  it("asks for a first version before offering AI", () => {
    const { project } = views();
    const html = markup(createElement(AiPanel, { project, version: null, enabled: true }));
    expect(html).toContain(AI_PANEL_COPY.noVersion);
  });

  it("offers the assistant switch, a try box and the declared features", () => {
    const { project, version } = views();
    const html = markup(createElement(AiPanel, { project, version, enabled: true }));
    expect(html).toContain('role="switch"');
    expect(html).toContain('aria-checked="true"');
    expect(html).toContain("Ask it what a visitor would ask");
    expect(html).toContain("Summarise a review");
    expect(html).toContain("Add a feature");
    expect(html).toContain(AI_PANEL_COPY.intro.slice(0, 40));
  });

  it("states usage, the per-address and shared limits, and the capacity state", () => {
    const usage = {
      guest: true,
      today: { used: 100, limit: 100 },
      resetsAt: "2026-11-27T00:00:00.000Z",
      perAddress: { minute: 10, hour: 30 },
      shared: { minute: 10, day: 2_000, usedThisMinute: 10 },
      assistantInputMax: 1_000,
    };
    const full = markup(createElement(UsageSummary, { usage }));
    expect(full).toContain("100 / 100 calls");
    expect(full).toContain(STUDIO_COPY.aiQuota);
    const busy = markup(
      createElement(UsageSummary, { usage: { ...usage, today: { used: 3, limit: 100 } } }),
    );
    expect(busy).toContain(STUDIO_COPY.aiAtCapacity);
  });
});

describe("AiResult", () => {
  it("renders an answer with numbered citations and the quote of each", () => {
    const html = render({
      ok: true,
      featureId: "assistant",
      output: {
        kind: "answer",
        text: "We walk dogs from 7am to 7pm [1].",
        refused: false,
        citations: [
          {
            pageId: "home",
            blockId: "faq",
            title: "Home · Questions",
            quote: "We walk dogs from 7am to 7pm on weekdays",
          },
        ],
      },
      servedBy: { provider: "nvidia", model: "minimax-m3.1-flash" },
      remainingToday: 199,
    });
    expect(html).toContain("Home · Questions");
    expect(html).toContain("We walk dogs from 7am to 7pm on weekdays");
    expect(html).toContain('href="#ai-citation-1"');
    expect(html).toContain("minimax-m3.1-flash");
    expect(html).toContain("199 calls left today");
  });

  it("says plainly when the pages do not answer, and when code answered without a model", () => {
    const html = render({
      ok: true,
      featureId: "assistant",
      output: {
        kind: "answer",
        text: "The pages do not answer that.",
        refused: true,
        citations: [],
      },
      servedBy: { provider: "code", model: "refusal" },
      remainingToday: 10,
    });
    expect(html).toContain("Not on these pages");
    expect(html).toContain("no model was asked");
  });

  it("shows the designed capacity and allowance states with when to retry", () => {
    const capacity = render({
      ok: false,
      error: { code: "at_capacity", message: STUDIO_COPY.aiAtCapacity, retryAfterSeconds: 42 },
    });
    expect(capacity).toContain("AI is at capacity");
    expect(capacity).toContain("Try again in 42 seconds.");
    const quota = render({
      ok: false,
      error: { code: "quota_exhausted", message: STUDIO_COPY.aiQuota, retryAfterSeconds: 7_200 },
    });
    expect(quota).toContain(STUDIO_COPY.aiQuota);
    expect(quota).toContain("Try again in about 2 hours.");
  });

  it("renders each feature kind", () => {
    expect(
      render({
        ok: true,
        featureId: "t",
        output: { kind: "classify", label: "Booking", confidence: "high" },
        servedBy: { provider: "p", model: "m" },
        remainingToday: 1,
      }),
    ).toContain("Booking");
    const extract = render({
      ok: true,
      featureId: "d",
      output: { kind: "extract", fields: { dogName: "Rex", date: null } },
      servedBy: { provider: "p", model: "m" },
      remainingToday: 1,
    });
    expect(extract).toContain("Rex");
    expect(extract).toContain("Not in the text");
  });
});

describe("the key dialog", () => {
  it("shows the key once with the filled delegate-ai.json, the expiry and the head rule", () => {
    const secret = `dpk_ABCDEFGH_${"x".repeat(32)}`;
    const html = markup(
      createElement(CreatedKey, {
        created: {
          key: {
            id: "00000000-0000-4000-8000-000000000001",
            projectId: PROJECT_ID,
            prefix: "dpk_ABCDEFGH",
            origins: ["https://dogs.example"],
            createdAt: "2026-11-26T09:00:00.000Z",
            expiresAt: "2026-12-03T09:00:00.000Z",
            revokedAt: null,
          },
          secret,
          config: {
            v: 1,
            gateway: "https://delegate.example/api/studio/ai/v1",
            projectId: PROJECT_ID,
            key: secret,
          },
          configPath: "delegate-ai.json",
          configNote: null,
          followsHead: STUDIO_COPY.aiKeyFollowsHead,
        },
        onDone: () => undefined,
      }),
    );
    expect(html).toContain("It is shown once");
    expect(html).toContain(secret);
    expect(html).toContain("3 December 2026");
    expect(html).toContain(STUDIO_COPY.aiKeyFollowsHead);
    expect(html).toContain("https://delegate.example/api/studio/ai/v1");
  });

  it("tells live, revoked and expired keys apart", () => {
    const base = {
      id: "00000000-0000-4000-8000-000000000001",
      projectId: PROJECT_ID,
      prefix: "dpk_ABCDEFGH",
      origins: ["https://dogs.example"],
      createdAt: "2026-11-26T09:00:00.000Z",
      expiresAt: "2026-12-03T09:00:00.000Z",
      revokedAt: null,
    };
    const now = Date.parse("2026-11-27T00:00:00Z");
    expect(keyStatus(base, now)).toBe("live");
    expect(keyStatus({ ...base, revokedAt: "2026-11-26T10:00:00.000Z" }, now)).toBe("revoked");
    expect(keyStatus(base, Date.parse("2026-12-04T00:00:00Z"))).toBe("expired");
  });
});

describe("feature drafts", () => {
  const existing: AiFeature[] = [
    { id: "summary", label: "Summary", inputMaxChars: 500, kind: "summarise", length: "short" },
  ];

  it("derives a unique slug id and camelCase field names", () => {
    expect(featureIdFor("Summary", ["summary"])).toBe("summary-2");
    expect(featureIdFor("Assistant", [])).toBe("assistant-2");
    expect(featureIdFor("  Sort my enquiries!  ", [])).toBe("sort-my-enquiries");
    expect(fieldNameFor("Dog name")).toBe("dogName");
    expect(fieldNameFor("E-mail address")).toBe("eMailAddress");
  });

  it("builds only features the spec schema accepts, with honest reasons otherwise", () => {
    const classify = draftToFeature(
      { ...EMPTY_DRAFT, kind: "classify", label: "Sort", labels: "Booking, Question, Booking" },
      existing,
    );
    expect(classify).toMatchObject({
      ok: true,
      feature: { id: "sort", kind: "classify", labels: ["Booking", "Question"] },
    });
    expect(
      draftToFeature(
        { ...EMPTY_DRAFT, kind: "classify", label: "Sort", labels: "Only one" },
        existing,
      ),
    ).toMatchObject({
      ok: false,
      issues: ["Classify needs 2 to 8 labels."],
    });
    const extract = draftToFeature(
      { ...EMPTY_DRAFT, kind: "extract", label: "Details", fields: "Dog name, Date" },
      existing,
    );
    expect(extract).toMatchObject({ ok: true, feature: { fields: ["dogName", "date"] } });
    expect(draftToFeature({ ...EMPTY_DRAFT, label: "" }, existing)).toMatchObject({ ok: false });
    if (classify.ok) expect(describeFeature(classify.feature)).toBe("One of: Booking, Question");
  });

  it("splits an answer into text and citation markers, and words a retry", () => {
    expect(answerParts("Open at 7 [1], closed Sunday [2].")).toEqual([
      { text: "Open at 7 " },
      { text: "[1]", citation: 1 },
      { text: ", closed Sunday " },
      { text: "[2]", citation: 2 },
      { text: "." },
    ]);
    expect(retryLabel(undefined)).toBeNull();
    expect(retryLabel(30)).toBe("Try again in 30 seconds.");
  });
});
