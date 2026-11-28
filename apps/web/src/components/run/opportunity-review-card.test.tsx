import {
  BUILD_BATCH_COPY,
  foldBuildBatch,
  parseRunEvent,
  type PlanStep,
  type RunEvent,
} from "@delegate/runtime";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import {
  BUILD_REVIEW_COPY,
  buildableKeys,
  initialReview,
  opportunityKey,
  reviewReducer,
  rowBuildFromBatchItem,
  type RowBuild,
} from "@/lib/runs/build-review";

import { BuildBatchPanel } from "./build-batch-panel";
import { OpportunityReviewCard, opportunityItems } from "./opportunity-review-card";
import { PlanApprovalCard } from "./plan-approval-card";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => undefined }) }));

const RUN = "00000000-0000-4000-8000-00000000000a";
const BATCH = "00000000-0000-4000-8000-00000000000b";
const CHILD = "00000000-0000-4000-8000-00000000000c";

const opportunities = Array.from({ length: 6 }, (_, index) => ({
  id: `o${String(index + 1)}`,
  title: `Opportunity number ${String(index + 1)}`,
  department: "Operations",
}));
const keys = opportunityItems(RUN, opportunities).map((item) => item.key);

function card(buildsByKey: Record<string, RowBuild> = {}) {
  return renderToStaticMarkup(
    createElement(OpportunityReviewCard, { runId: RUN, opportunities, buildsByKey }),
  );
}

function batchEvents(): RunEvent[] {
  const drafts = [
    {
      type: "run.created",
      payload: {
        workspaceId: "00000000-0000-4000-8000-000000000001",
        missionId: "build-batch",
        input: {
          sourceRunId: RUN,
          items: opportunities.slice(0, 3).map((opportunity) => ({
            key: opportunityKey(RUN, opportunity.id),
            source: { kind: "opportunity", runId: RUN, opportunityId: opportunity.id },
          })),
        },
        actor: { type: "guest", id: "u1" },
        budget: { maxTokens: 1000, maxMicroUsd: 0 },
      },
    },
    ...opportunities.slice(0, 3).map((opportunity, index) => ({
      type: "build.item.queued",
      payload: { key: opportunityKey(RUN, opportunity.id), position: index + 1 },
    })),
    {
      type: "build.item.started",
      payload: {
        key: opportunityKey(RUN, "o1"),
        childRunId: CHILD,
        projectId: "00000000-0000-4000-8000-00000000000d",
        templateId: "vite-react",
      },
    },
  ];
  return drafts.map((draft, index) =>
    parseRunEvent({
      ...draft,
      runId: BATCH,
      seq: index + 1,
      at: new Date(1e12 + index * 1000).toISOString(),
    }),
  );
}

describe("opportunity review card", () => {
  it("renders Build on every opportunity and Build all (6)", () => {
    const html = card();
    expect(html.match(/>Build<\/button>/g)).toHaveLength(6);
    expect(html.match(/aria-label="Build: Opportunity number/g)).toHaveLength(6);
    expect(html).toContain(BUILD_REVIEW_COPY.buildAll(6));
    expect(html).toContain("Build all (6)");
    expect(html).toContain("Approve all");
    expect(html).not.toMatch(/guest|github/i);
  });

  it("Approve all marks every row approved without building", () => {
    const approved = reviewReducer(initialReview(), { type: "approve-all", keys });
    expect(keys.every((key) => approved.approved[key] === true)).toBe(true);
    expect(approved.builds).toEqual({});
    expect(buildableKeys(approved, keys)).toEqual(keys);
    const one = reviewReducer(initialReview(), { type: "approve", key: keys[0] ?? "" });
    expect(Object.keys(one.approved)).toEqual([keys[0]]);
  });

  it("shows queue position from the batch fold", () => {
    const fold = foldBuildBatch(batchEvents());
    const buildsByKey = Object.fromEntries(
      fold.items.map((item) => [item.key, rowBuildFromBatchItem(item)]),
    );
    const html = card(buildsByKey);
    expect(html).toContain(BUILD_BATCH_COPY.waiting(2));
    expect(html).toContain(BUILD_BATCH_COPY.waiting(3));
    expect(html).toContain("Waiting for a build slot (position 2)");
    expect(html).toContain(BUILD_BATCH_COPY.building);
    expect(html).toContain(`href="/runs/${CHILD}"`);
    expect(html).toContain("Build all (3)");
  });

  it("queues every item of Build all with its position and links a finished build", () => {
    const queued = reviewReducer(initialReview(), { type: "batch", keys, batchRunId: BATCH });
    expect(keys.map((key) => queued.builds[key])).toEqual(
      keys.map((_key, index) => ({ state: "queued", position: index + 1 })),
    );
    const settled = reviewReducer(queued, {
      type: "status",
      status: {
        batchRunId: BATCH,
        builds: [{ key: keys[0] ?? "", state: "verified", runId: CHILD }],
      },
    });
    expect(settled.builds[keys[0] ?? ""]).toEqual({ state: "verified", runId: CHILD });
    const html = card({ ...settled.builds });
    expect(html).toContain(BUILD_BATCH_COPY.open);
    expect(html).toContain(BUILD_REVIEW_COPY.verified);
  });

  it("offers Build again beside Open build after a build failed, and Build all includes it", () => {
    const failed = reviewReducer(initialReview(), {
      type: "status",
      status: {
        batchRunId: null,
        builds: [{ key: keys[0] ?? "", state: "failed", runId: CHILD }],
      },
    });
    expect(buildableKeys(failed, keys)).toEqual(keys);
    const html = card({ ...failed.builds });
    expect(html).toContain(`aria-label="${BUILD_REVIEW_COPY.buildAgain}: Opportunity number 1"`);
    expect(html).toContain(`href="/runs/${CHILD}"`);
    expect(html).toContain(BUILD_REVIEW_COPY.open);
    expect(html).toContain(BUILD_REVIEW_COPY.failed);
    expect(html).toContain("Build all (6)");
  });

  it("puts a refused build back with the server's neutral message", () => {
    const starting = reviewReducer(initialReview(), { type: "starting", keys });
    const refused = reviewReducer(starting, {
      type: "refused",
      keys,
      message: BUILD_BATCH_COPY.busy,
    });
    expect(refused.error).toBe(BUILD_BATCH_COPY.busy);
    expect(buildableKeys(refused, keys)).toEqual(keys);
  });

  it("lists a batch run's queue with each item's position and child run", () => {
    const html = renderToStaticMarkup(
      createElement(BuildBatchPanel, {
        runId: BATCH,
        events: batchEvents(),
        state: null,
        running: true,
      }),
    );
    expect(html).toContain("Suggestion o1");
    expect(html).toContain(BUILD_BATCH_COPY.waiting(3));
    expect(html).toContain(`href="/runs/${CHILD}"`);
    expect(html).toContain(`href="/runs/${RUN}"`);
  });
});

const STEP: Omit<PlanStep, "id" | "objective"> = {
  role: "researcher",
  inputs: [],
  capabilities: ["web.fetch"],
  acceptance: ["Done"],
  budgetShare: 0.4,
};

describe("plan approval card build buttons", () => {
  const research: PlanStep = { ...STEP, id: "s1", objective: "Research what competitors charge" };
  const product: PlanStep = {
    ...STEP,
    id: "s2",
    objective: "Build a booking page for walk-in customers",
  };

  it("shows Build all beside Approve plan only when a step is buildable", () => {
    const render = (steps: PlanStep[], buildFromSuggestions = true) =>
      renderToStaticMarkup(
        createElement(PlanApprovalCard, {
          runId: RUN,
          version: 1,
          steps,
          missionId: "custom-goal",
          buildFromSuggestions,
        }),
      );
    const buildable = render([research, product]);
    expect(buildable).toContain("Approve plan");
    expect(buildable).toContain("Build all (1)");
    expect(buildable).toContain('aria-label="Build: Build a booking page');
    expect(buildable).not.toContain('aria-label="Build: Research');

    const none = render([research]);
    expect(none).toContain("Approve plan");
    expect(none).not.toContain("Build all");

    const off = render([research, product], false);
    expect(off).not.toContain("Build all");
  });
});
