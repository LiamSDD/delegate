import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";

import type { ActivityItem } from "@/lib/runs/run-view";

import { ActivityItemCard } from "./activity-lane";

const TIER_WORDS = /\b(?:guests?|demo)\b/i;

function text(html: string): string {
  return html
    .replace(/<!--.*?-->/gs, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ");
}

const items: ActivityItem[] = [
  {
    kind: "policy",
    key: "p1",
    seq: 1,
    tool: "web.fetch",
    decision: "allow",
    policyId: "guest-demo",
    reason: "Capability granted and no rule denied or required approval",
  },
  {
    kind: "policy",
    key: "p2",
    seq: 2,
    tool: "github.open_pr",
    decision: "deny",
    policyId: "ship-demo",
    reason: "Policy ship-demo denies pull requests here: Tool github.open_pr is not allowed",
  },
  {
    kind: "approval",
    key: "a1",
    seq: 3,
    summary: "Open a pull request",
    reason: "Tool github.open_pr requires human approval",
    policyId: "guest-demo+connectors",
  },
];

describe("activity lane policy cards", () => {
  it("names policies by their display ids, never a guest or demo token", () => {
    const rendered = items.map((item) =>
      text(renderToString(createElement(ActivityItemCard, { item, fresh: false }))),
    );
    expect(rendered[0]).toContain("· hosted-research");
    expect(rendered[1]).toContain("rule ship-patch-only");
    expect(rendered[1]).toContain("Policy ship-patch-only denies pull requests here");
    expect(rendered[2]).toContain("· hosted-research+connectors");
    for (const card of rendered) expect(card).not.toMatch(TIER_WORDS);
  });
});
