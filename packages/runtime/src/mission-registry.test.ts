import {
  defaultPolicy,
  ownerDefaultPolicy,
  shipConnectedPolicy,
  shipDemoPolicy,
  shipOwnerPolicy,
  STUDIO_PUBLISH_TOOL as POLICY_PUBLISH_TOOL,
  studioBuildPolicy,
  studioShipConnectedPolicy,
  studioShipGuestPolicy,
  CAPABILITIES,
} from "@delegate/policy";
import {
  SITE_PUBLISH_CAPABILITY,
  STUDIO_ARTIFACT_KINDS,
  STUDIO_MISSION_IDS,
  STUDIO_PUBLISH_TOOL,
  STUDIO_SHIP_STEP_IDS,
  STUDIO_STEP_IDS,
} from "@delegate/studio";
import { describe, expect, it } from "vitest";

import { CHILD_MISSION_IDS, PlanStepsSchema, foldRun, type RunEventDraft } from "./events";
import {
  BUILD_AGENT_FETCH_PAGES,
  MISSION_RUNTIMES,
  missionRuntime,
  RESEARCH_FETCH_PAGES,
} from "./mission-registry";
import { MISSION_IDS, MISSIONS, studioPlan, studioShipPlan } from "./missions";
import { CORE_PROMPT_FILES, RUNTIME_PROMPT_FILES, runMission } from "./server";

describe("mission registry", () => {
  it("has exactly one runtime entry per registered mission", () => {
    expect(Object.keys(MISSION_RUNTIMES).sort()).toEqual([...MISSION_IDS].sort());
    expect(missionRuntime("autopilot")).toBeUndefined();
    expect(missionRuntime("constructor")).toBeUndefined();
  });

  it("keeps restorability, page budgets and policy sets of the existing missions", () => {
    const restorable = MISSION_IDS.filter((id) => MISSION_RUNTIMES[id].restorable).sort();
    expect(restorable).toEqual([
      "build-agent",
      "custom-goal",
      "repo-xray",
      "ship-a-pr",
      "studio",
      "studio-ship",
    ]);
    expect(MISSION_RUNTIMES["build-agent"].fetchPages).toBe(BUILD_AGENT_FETCH_PAGES);
    for (const id of ["company-xray", "automation-audit", "custom-goal", "repo-xray"] as const) {
      expect(MISSION_RUNTIMES[id].fetchPages).toBe(RESEARCH_FETCH_PAGES);
      expect(MISSION_RUNTIMES[id].policies("public-demo", false)).toEqual([defaultPolicy]);
      expect(MISSION_RUNTIMES[id].policies("public-demo", true)).toEqual([defaultPolicy]);
      expect(MISSION_RUNTIMES[id].policies("owner", false)).toEqual([ownerDefaultPolicy]);
    }
    const ship = MISSION_RUNTIMES["ship-a-pr"];
    expect(ship.policies("public-demo", false)).toEqual([shipDemoPolicy]);
    expect(ship.policies("public-demo", true)).toEqual([shipConnectedPolicy]);
    expect(ship.policies("owner", false)).toEqual([shipOwnerPolicy]);
  });

  it("gives Studio builds the artifact-only policy and guests no way to publish", () => {
    expect(MISSION_RUNTIMES.studio.policies("public-demo", true)).toEqual([studioBuildPolicy]);
    expect(MISSION_RUNTIMES["studio-ship"].policies("public-demo", false)).toEqual([
      studioShipGuestPolicy,
    ]);
    expect(MISSION_RUNTIMES["studio-ship"].policies("public-demo", true)).toEqual([
      studioShipConnectedPolicy,
    ]);
  });
});

describe("studio missions", () => {
  it("are registered with their contract ids, deliverables and capabilities", () => {
    expect(STUDIO_MISSION_IDS.every((id) => id in MISSIONS)).toBe(true);
    expect(MISSIONS.studio.deliverableKind).toBe(STUDIO_ARTIFACT_KINDS.version);
    expect(MISSIONS["studio-ship"].deliverableKind).toBe(STUDIO_ARTIFACT_KINDS.shipResult);
    expect(MISSIONS.studio.capabilities).toEqual([CAPABILITIES.artifactWrite]);
    expect(SITE_PUBLISH_CAPABILITY).toBe(CAPABILITIES.sitePublish);
    expect(STUDIO_PUBLISH_TOOL).toBe(POLICY_PUBLISH_TOOL);
  });

  it("have fixed plans whose steps are the contract step ids and stay inside the mission grant", () => {
    for (const mode of ["create", "change"] as const) {
      const plan = PlanStepsSchema.parse(studioPlan(mode));
      expect(plan.map((step) => step.id)).toEqual(Object.values(STUDIO_STEP_IDS));
      expect(plan.flatMap((step) => step.capabilities)).toEqual(
        plan.map(() => CAPABILITIES.artifactWrite),
      );
    }
    const ship = PlanStepsSchema.parse(studioShipPlan());
    expect(ship.map((step) => step.id)).toEqual(Object.values(STUDIO_SHIP_STEP_IDS));
    const granted: readonly string[] = MISSIONS["studio-ship"].capabilities;
    for (const step of ship)
      for (const capability of step.capabilities) expect(granted).toContain(capability);
  });

  it("may be an Autopilot child for builds, never for shipping", () => {
    expect(CHILD_MISSION_IDS).toContain("studio");
    expect(CHILD_MISSION_IDS).not.toContain("studio-ship");
    expect(CHILD_MISSION_IDS).not.toContain("autopilot");
  });

  it("fail honestly until their workstreams land, without calling a model", async () => {
    for (const [missionId, input] of [
      [
        "studio",
        {
          mode: "create",
          projectId: "00000000-0000-4000-8000-000000000001",
          brief: "A habit tracker",
        },
      ],
      [
        "studio-ship",
        {
          target: "share",
          projectId: "00000000-0000-4000-8000-000000000001",
          versionId: "00000000-0000-4000-8000-000000000002",
        },
      ],
    ] as const) {
      const events: RunEventDraft[] = [];
      const result = await runMission({
        runId: "run_1",
        missionId,
        input,
        context: { audience: "public-demo", classification: "public" },
        env: {},
        emit: (event) => {
          events.push(event);
          return Promise.resolve();
        },
      });
      expect(result.status).toBe("failed");
      expect(events.map((event) => event.type)).toEqual(["run.failed"]);
      expect(events[0]).toMatchObject({ payload: { error: { code: "studio_not_available" } } });
    }
  });

  it("reject an invalid input before anything else runs", async () => {
    const events: RunEventDraft[] = [];
    const result = await runMission({
      runId: "run_1",
      missionId: "studio",
      input: { mode: "create", projectId: "not-a-uuid", brief: "x" },
      context: { audience: "public-demo", classification: "public" },
      env: {},
      emit: (event) => {
        events.push(event);
        return Promise.resolve();
      },
    });
    expect(result.status).toBe("failed");
    expect(events[0]).toMatchObject({ payload: { error: { code: "invalid_input" } } });
    expect(() => foldRun([])).toThrow();
  });
});

describe("prompt registry", () => {
  it("is the core prompt files plus each feature's own list", () => {
    for (const [key, file] of Object.entries(CORE_PROMPT_FILES))
      expect((RUNTIME_PROMPT_FILES as Record<string, string>)[key]).toBe(file);
    expect(Object.keys(RUNTIME_PROMPT_FILES).length).toBeGreaterThanOrEqual(
      Object.keys(CORE_PROMPT_FILES).length,
    );
  });
});
