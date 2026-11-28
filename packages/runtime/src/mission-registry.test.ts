import {
  buildBatchPolicy,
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
  customAgentPolicy,
} from "@delegate/policy";
import {
  SITE_PUBLISH_CAPABILITY,
  STUDIO_ARTIFACT_KINDS,
  STUDIO_MISSION_IDS,
  STUDIO_PUBLISH_TOOL,
  STUDIO_SHIP_STEP_IDS,
  STUDIO_STEP_IDS,
} from "@delegate/studio";
import { createFakeStudioDeps } from "@delegate/studio/testing";
import { describe, expect, it } from "vitest";

import { agentSpecHash } from "./agents/hash";
import { AgentSpecSchema } from "./agents/spec";
import { CHILD_MISSION_IDS, PlanStepsSchema, type RunEventDraft } from "./events";
import {
  BUILD_AGENT_FETCH_PAGES,
  MISSION_RUNTIMES,
  missionPolicies,
  missionRuntime,
  RESEARCH_FETCH_PAGES,
} from "./mission-registry";
import { MISSION_IDS, MISSIONS, studioPlan, studioShipPlan } from "./missions";
import {
  CORE_PROMPT_FILES,
  RUNTIME_PROMPT_FILES,
  runMission,
  type RunMissionOptions,
} from "./server";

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
      "build-batch",
      "custom-goal",
      "repo-xray",
      "ship-a-pr",
      "studio",
      "studio-code",
      "studio-code-ship",
      "studio-embed",
      "studio-public",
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

  it("chooses the Studio ship policy from the connected GitHub login, never from an installation finder", () => {
    const base = { env: {} } as unknown as RunMissionOptions;
    const findInstallation = (() => Promise.resolve(null)) as unknown as NonNullable<
      RunMissionOptions["findInstallation"]
    >;
    const studio = createFakeStudioDeps();
    const connected = createFakeStudioDeps({ githubLogin: "octocat" });
    expect(missionPolicies("studio-ship", "public-demo", { ...base, findInstallation })).toEqual([
      studioShipGuestPolicy,
    ]);
    expect(
      missionPolicies("studio-ship", "public-demo", { ...base, findInstallation, studio }),
    ).toEqual([studioShipGuestPolicy]);
    expect(missionPolicies("studio-ship", "public-demo", { ...base, studio: connected })).toEqual([
      studioShipConnectedPolicy,
    ]);
    expect(missionPolicies("ship-a-pr", "public-demo", { ...base, findInstallation })).toEqual([
      shipConnectedPolicy,
    ]);
    expect(missionPolicies("ship-a-pr", "public-demo", { ...base, studio: connected })).toEqual([
      shipDemoPolicy,
    ]);
  });
});

describe("the saved-agent mission", () => {
  const agent = AgentSpecSchema.parse({
    name: "Researcher",
    slug: "researcher",
    instructions: "Research the question.",
    roles: { main: "worker" },
    tools: [{ kind: "web-fetch" }],
    knowledge: [],
    triggers: [],
    evals: [],
    approvals: { sideEffects: "ask" },
  });
  const input = {
    agentId: "0b5a3c1e-6f7d-4e2a-9b8c-1d2e3f4a5b6c",
    specHash: agentSpecHash(agent),
    spec: agent,
    message: "What changed this week?",
  };

  it("is registered, not restorable, and keeps its capabilities fixed", () => {
    expect(MISSIONS["custom-agent"].deliverableKind).toBe("agent-reply");
    const runtime = MISSION_RUNTIMES["custom-agent"];
    expect(runtime.restorable).toBe(false);
    expect(runtime.fixedCapabilities).toBe(true);
  });

  it("builds its policy from the agent spec in the run input", () => {
    const base = { env: {}, input } as unknown as RunMissionOptions;
    expect(missionPolicies("custom-agent", "public-demo", base)).toEqual([
      customAgentPolicy(agent, defaultPolicy),
    ]);
    expect(missionPolicies("custom-agent", "owner", base)).toEqual([
      customAgentPolicy(agent, ownerDefaultPolicy),
    ]);
    const [unreadable] = missionPolicies("custom-agent", "public-demo", {
      ...base,
      input: { message: "no spec" },
    });
    expect(unreadable?.rules.find((rule) => rule.kind === "capability_allowlist")).toMatchObject({
      capabilities: [CAPABILITIES.artifactWrite],
    });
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

  it("runs Build all under the batch policy for every audience", () => {
    expect(MISSION_RUNTIMES["build-batch"].policies("public-demo", false)).toEqual([
      buildBatchPolicy,
    ]);
    expect(MISSION_RUNTIMES["build-batch"].policies("owner", true)).toEqual([buildBatchPolicy]);
    expect(MISSION_RUNTIMES["build-batch"].fetchPages).toBe(0);
  });

  it("may be an Autopilot child for builds, never for shipping", () => {
    expect(CHILD_MISSION_IDS).toContain("studio");
    expect(CHILD_MISSION_IDS).not.toContain("studio-ship");
    expect(CHILD_MISSION_IDS).not.toContain("autopilot");
    expect(CHILD_MISSION_IDS).toContain("studio-code");
    expect(CHILD_MISSION_IDS).not.toContain("build-batch");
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
