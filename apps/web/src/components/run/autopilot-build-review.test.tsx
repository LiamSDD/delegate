import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { BUILD_REVIEW_COPY, planStepKey } from "@/lib/runs/build-review";

import {
  AUTOPILOT_BUILD_COPY,
  AutopilotBuildReview,
  autopilotBuildItems,
} from "./autopilot-build-review";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => undefined }) }));

const RUN = "00000000-0000-4000-8000-0000000000a1";
const GOAL = "A booking page for a walk-in barber";
const brief = { nodeId: "brief", missionId: "custom-goal", label: "Goal brief" };
const studio = { nodeId: "studio", missionId: "studio", label: "Studio build" };

describe("Build on Autopilot's product step", () => {
  it("offers Build and Build all for the Studio step, keyed like the server's plan step", () => {
    const items = autopilotBuildItems(RUN, [brief, studio], GOAL);
    expect(items).toEqual([
      {
        key: planStepKey(RUN, "studio"),
        title: GOAL,
        detail: "Studio build",
        body: { kind: "plan-step", stepId: "studio" },
      },
    ]);
    const html = renderToStaticMarkup(
      createElement(AutopilotBuildReview, { runId: RUN, nodes: [brief, studio], goal: GOAL }),
    );
    expect(html).toContain(AUTOPILOT_BUILD_COPY.heading);
    expect(html).toContain(`aria-label="${BUILD_REVIEW_COPY.build}: ${GOAL}"`);
    expect(html).toContain(BUILD_REVIEW_COPY.buildAll(1));
    expect(html).not.toMatch(/guest|github/i);
  });

  it("shows nothing while no buildable step is planned", () => {
    expect(autopilotBuildItems(RUN, [brief], GOAL)).toEqual([]);
    expect(
      renderToStaticMarkup(
        createElement(AutopilotBuildReview, { runId: RUN, nodes: [brief], goal: GOAL }),
      ),
    ).toBe("");
  });
});
