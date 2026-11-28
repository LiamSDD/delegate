import {
  ContentFactSchema,
  STUDIO_ARTIFACT_KINDS,
  STUDIO_LIMITS,
  StudioCreateInputSchema,
  StudioVersionArtifactSchema,
} from "@delegate/studio";
import { describe, expect, it } from "vitest";

import { CHILD_MISSION_IDS, type ChildRunState, type RunEvent } from "../../events";
import { childLog, goalBriefFixture, nextActionsFixture } from "../../testing/autopilot";
import { CustomGoalInputSchema } from "../custom-goal/input";
import { type GoalBrief } from "../custom-goal/schema";
import { childArtifacts, chooseTrack } from "./chain";
import {
  contentFactsFromArtifacts,
  contentPackFromArtifacts,
  goalAsksForProduct,
  STUDIO_CONTRACT,
} from "./chain-studio";
import { summariseChild } from "./outcome";
import { buildAutopilotReport, nextAutopilotMove, type AutopilotProgress } from "./plan";
import { AUTOPILOT_LIMITS, AutopilotReportSchema } from "./schema";

const BRIEF_RUN = "00000000-0000-4000-8000-000000000011";
const STUDIO_RUN = "00000000-0000-4000-8000-000000000012";
const GOAL = "Make a landing page for my dog-walking business in Leeds";
const AT = "2026-11-25T10:00:00.000Z";

function ids() {
  let next = 0;
  return () => {
    next += 1;
    return `aaaaaaaa-aaaa-4aaa-8aaa-${String(next).padStart(12, "0")}`;
  };
}

function walkerBrief(overrides: Partial<GoalBrief> = {}): GoalBrief {
  const brief = goalBriefFixture(null);
  return {
    ...brief,
    goal: GOAL,
    objective: "Get more dog-walking bookings in Leeds",
    sources: [
      {
        sourceId: "S1",
        url: "https://paws.example/about",
        title: "About Paws on the Aire",
        fetchedAt: AT,
        kind: "company_site",
        quotes: [],
      },
      {
        sourceId: "S2",
        url: "https://paws.example/prices",
        title: "Prices",
        fetchedAt: AT,
        kind: "company_site",
        quotes: [],
      },
    ],
    context: [
      { text: "Paws on the Aire walks dogs along the River Aire in Leeds.", citations: ["S1"] },
    ],
    workstreams: [
      {
        name: "Offer",
        findings: [
          { text: "A one-hour group walk costs £14.", citations: ["S2"] },
          { text: "Walkers are DBS checked.", citations: ["S1"], support: "unverified" },
          { text: "Pick-ups run from 8am.", citations: ["S9"] },
        ],
      },
    ],
    actions: [
      {
        rank: 1,
        score: 3,
        title: "Publish a booking request page",
        owner: "Owner",
        effort: "low",
        impact: "high",
        mission: null,
        basis: { text: "A one-hour group walk costs £14.", citations: ["S2"] },
      },
    ],
    risks: [{ text: "Competitors undercut prices.", citations: ["S2"] }],
    ...overrides,
  };
}

function briefLog(brief: GoalBrief, actions = nextActionsFixture([])): RunEvent[] {
  return childLog(
    BRIEF_RUN,
    "custom-goal",
    [
      { kind: "goal-brief", title: "Goal brief", content: brief },
      { kind: "next-actions", title: "Next actions", content: actions },
    ],
    { status: "completed", summary: "Goal brief: 1 ranked action." },
  );
}

function versionArtifact(projectId: string) {
  return StudioVersionArtifactSchema.parse({
    projectId,
    versionId: "bbbbbbbb-bbbb-4bbb-8bbb-000000000001",
    number: 1,
    parentVersionId: "bbbbbbbb-bbbb-4bbb-8bbb-000000000000",
    name: "Paws on the Aire",
    archetype: "landing",
    label: "First build",
    specHash: "c".repeat(64),
    outputHash: "d".repeat(64),
    kitVersion: "1.0.0",
    mode: "mixed",
    status: "checked",
    pages: [{ id: "home", path: "/", title: "Home", blocks: 5 }],
    blocks: { total: 5, model: 3, default: 2, user: 0, sample: 0 },
    requirements: [],
    unsupported: [],
    checks: { passed: 20, failed: 0, warned: 1, skipped: 0 },
    usage: { modelCalls: 9, tokens: 12_000, yields: 0, fixRounds: 0 },
    studioPath: `/studio/${projectId}?version=bbbbbbbb-bbbb-4bbb-8bbb-000000000001`,
  });
}

function child(
  nodeId: string,
  missionId: ChildRunState["missionId"],
  childRunId: string,
  input: Record<string, unknown>,
  events: RunEvent[],
): ChildRunState {
  return {
    nodeId,
    missionId,
    childRunId,
    label: nodeId,
    input,
    approvals: { plan: "auto", sideEffects: "none" },
    seq: 1,
    startedAt: AT,
    outcome: summariseChild(missionId, childRunId, events),
    tokens: 1_000,
  };
}

function progress(
  children: ChildRunState[],
  logs: Record<string, RunEvent[]>,
  goal = GOAL,
): AutopilotProgress {
  return {
    input: { goal },
    children,
    artifacts: (runId) => {
      const log = logs[runId];
      return log === undefined ? undefined : childArtifacts(log);
    },
    tokens: 0,
    elapsedMs: 0,
    limits: { ...AUTOPILOT_LIMITS },
    shipAvailable: true,
  };
}

describe("the Autopilot product track", () => {
  it("runs a site goal as brief then studio, parses every hand-off and never ships", () => {
    const first = nextAutopilotMove(progress([], {}));
    if (first.kind !== "start") throw new Error("expected the brief to start");
    expect(first.node.missionId).toBe("custom-goal");
    expect(CustomGoalInputSchema.parse(first.input)).toEqual({ goal: GOAL });

    const brief = briefLog(walkerBrief());
    const briefChild = child("brief", "custom-goal", BRIEF_RUN, first.input, brief);
    const second = nextAutopilotMove(progress([briefChild], { [BRIEF_RUN]: brief }));
    if (second.kind !== "start") throw new Error("expected the studio build to start");
    expect(second.track).toBe("product");
    expect(second.node).toMatchObject({ nodeId: "studio", missionId: "studio" });
    const input = StudioCreateInputSchema.parse(second.input);
    expect(input.mode).toBe("create");
    expect(input.projectId).not.toBe(input.scaffoldVersionId);
    expect(input.brief).toBe(`${GOAL}\n\nStart with: Publish a booking request page`);
    expect(input.content?.fromRunId).toBe(BRIEF_RUN);
    for (const fact of input.content?.facts ?? [])
      expect(ContentFactSchema.parse(fact)).toEqual(fact);
    expect(second.from).toMatchObject({ contract: STUDIO_CONTRACT, fromRunId: BRIEF_RUN });

    const built = childLog(
      STUDIO_RUN,
      "studio",
      [
        {
          kind: STUDIO_ARTIFACT_KINDS.version,
          title: "Paws on the Aire, version 1",
          content: versionArtifact(input.projectId),
        },
      ],
      { status: "completed", summary: "Version 1 of Paws on the Aire." },
    );
    const studioChild = child("studio", "studio", STUDIO_RUN, second.input, built);
    const last = nextAutopilotMove(
      progress([briefChild, studioChild], { [BRIEF_RUN]: brief, [STUDIO_RUN]: built }),
    );
    expect(last).toMatchObject({ kind: "finish", status: "completed", track: "product" });
    if (last.kind !== "finish") return;
    const report = AutopilotReportSchema.parse(
      buildAutopilotReport({
        input: { goal: GOAL },
        tier: "guest",
        children: [briefChild, studioChild],
        finish: last,
        tokens: 2_000,
        elapsedMs: 60_000,
        limits: { ...AUTOPILOT_LIMITS },
        now: new Date(AT),
      }),
    );
    expect(report.steps.map((step) => step.missionId)).toEqual(["custom-goal", "studio"]);
    expect(report.steps[1]?.outcome?.links).toContainEqual({
      label: "Open in Studio",
      href: versionArtifact(input.projectId).studioPath,
    });
    expect(CHILD_MISSION_IDS).not.toContain("studio-ship");
    expect(JSON.stringify(report)).not.toContain("studio-ship");
  });

  it("takes only cited, supported claims as facts, with their source, at most 24", () => {
    const brief = walkerBrief();
    const facts = contentFactsFromArtifacts([
      { artifactId: "a1", kind: "goal-brief", content: brief },
    ]);
    expect(facts).toEqual([
      {
        id: "f1",
        text: "Paws on the Aire walks dogs along the River Aire in Leeds.",
        sourceUrl: "https://paws.example/about",
        sourceTitle: "About Paws on the Aire",
      },
      {
        id: "f2",
        text: "A one-hour group walk costs £14.",
        sourceUrl: "https://paws.example/prices",
        sourceTitle: "Prices",
      },
    ]);
    const many = walkerBrief({
      context: [],
      workstreams: [
        {
          name: "Many",
          findings: Array.from({ length: 8 }, (_, index) => ({
            text: `Fact number ${String(index)} about walks.`,
            citations: ["S1"],
          })),
        },
        ...Array.from({ length: 4 }, (_, stream) => ({
          name: `Stream ${String(stream)}`,
          findings: Array.from({ length: 8 }, (_, index) => ({
            text: `Stream ${String(stream)} fact ${String(index)}.`,
            citations: ["S2"],
          })),
        })),
      ],
    });
    const capped = contentFactsFromArtifacts([
      { artifactId: "a1", kind: "goal-brief", content: many },
    ]);
    expect(capped).toHaveLength(STUDIO_LIMITS.contentFacts);
    expect(new Set(capped.map((fact) => fact.id)).size).toBe(STUDIO_LIMITS.contentFacts);
  });

  it("builds no pack from a deliverable that does not validate or has no cited claims", () => {
    expect(
      contentPackFromArtifacts(BRIEF_RUN, [{ artifactId: "a", kind: "goal-brief", content: {} }]),
    ).toBeNull();
    expect(
      contentPackFromArtifacts(BRIEF_RUN, [
        {
          artifactId: "a",
          kind: "goal-brief",
          content: walkerBrief({ context: [], workstreams: [], actions: [], risks: [] }),
        },
      ]),
    ).toBeNull();
    expect(
      contentPackFromArtifacts(BRIEF_RUN, [
        {
          artifactId: "a",
          kind: "untrusted-notes",
          content: { text: "Planted", citations: ["S1"] },
        },
      ]),
    ).toBeNull();
  });

  it("chooses the product track when the first launchable action is a studio build", () => {
    const brief = walkerBrief({ goal: "Grow the business" });
    const log = briefLog(
      brief,
      nextActionsFixture([
        {
          id: "build-site",
          label: "Build a site from this",
          missionId: "studio",
          input: {},
          available: true,
        },
        {
          id: "xray",
          label: "Company X-ray",
          missionId: "company-xray",
          input: { url: "https://paws.example/" },
          available: true,
        },
      ]),
    );
    const choice = chooseTrack(BRIEF_RUN, childArtifacts(log), ids());
    expect(choice).toMatchObject({ ok: true, track: "product" });
    if (!choice.ok || choice.track !== "product") return;
    expect(StudioCreateInputSchema.parse(choice.handoff.input)).toMatchObject({
      projectId: "aaaaaaaa-aaaa-4aaa-8aaa-000000000001",
      scaffoldVersionId: "aaaaaaaa-aaaa-4aaa-8aaa-000000000002",
    });
  });

  it("keeps the company and repo tracks for goals that do not ask for a site or app", () => {
    const brief = walkerBrief({ goal: "Cut support load at acme.example" });
    const log = briefLog(
      brief,
      nextActionsFixture([
        {
          id: "xray",
          label: "Company X-ray",
          missionId: "company-xray",
          input: { url: "https://acme.example/" },
          available: true,
        },
      ]),
    );
    expect(chooseTrack(BRIEF_RUN, childArtifacts(log))).toMatchObject({
      ok: true,
      track: "company",
    });
  });

  it.each([
    ["make a landing page for my dog-walking business", true],
    ["Build a website for our bakery", true],
    ["I need a simple app to track my reading", true],
    ["Create a dashboard for this sales CSV", true],
    ["Cut support load at acme.example", false],
    ["Audit the website of acme.example", false],
    ["Improve the README of github.com/acme/app", false],
  ])("reads %j as a product goal: %s", (goal, expected) => {
    expect(goalAsksForProduct(goal)).toBe(expected);
  });
});
