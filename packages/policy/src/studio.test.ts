import { describe, expect, it } from "vitest";

import {
  CAPABILITIES,
  GITHUB_API_HOST,
  GITHUB_OPEN_PR_TOOL,
  SIDE_EFFECT_CAPABILITIES,
  defaultPolicy,
} from "./defaults";
import { evaluate } from "./engine";
import {
  STUDIO_PUBLISH_TOOL,
  studioBuildPolicies,
  studioBuildPolicy,
  studioShipConnectedPolicy,
  studioShipGuestPolicy,
  studioShipOwnerPolicy,
  studioShipPolicies,
} from "./studio";
import { type PolicyContext } from "./types";

const base: PolicyContext = {
  workspaceId: "ws_1",
  runId: "run_1",
  stepId: "fill",
  actor: { type: "agent", id: "a_1" },
  tool: "write_artifact",
  capability: CAPABILITIES.artifactWrite,
  grantedCapabilities: [CAPABILITIES.artifactWrite],
  argsSummary: "studio-version",
  targetDomain: undefined,
  dataClassification: "public",
  provider: { id: "nvidia", terms: "public-demo-ok" },
  estimatedCostMicroUsd: 0,
  spentRunMicroUsd: 0,
  spentDayMicroUsd: 0,
};

const publish: PolicyContext = {
  ...base,
  stepId: "deliver",
  actor: { type: "system", id: "studio-ship" },
  tool: STUDIO_PUBLISH_TOOL,
  capability: CAPABILITIES.sitePublish,
  grantedCapabilities: [CAPABILITIES.sitePublish],
  argsSummary: "share link for project p, version v",
  provider: undefined,
};

const openPr: PolicyContext = {
  ...publish,
  tool: GITHUB_OPEN_PR_TOOL,
  capability: CAPABILITIES.repoWrite,
  grantedCapabilities: [CAPABILITIES.repoWrite],
  argsSummary: "PR on owner/repo",
  targetDomain: GITHUB_API_HOST,
};

describe("studio build policy", () => {
  it("lets builder agents write artifacts and nothing else", () => {
    expect(evaluate([studioBuildPolicy], base).decision).toBe("allow");
    for (const [tool, capability, targetDomain] of [
      ["fetch_page", CAPABILITIES.webFetch, "example.com"],
      ["run", CAPABILITIES.sandboxExec, undefined],
      ["write_file", CAPABILITIES.sandboxWrite, undefined],
      [STUDIO_PUBLISH_TOOL, CAPABILITIES.sitePublish, undefined],
      [GITHUB_OPEN_PR_TOOL, CAPABILITIES.repoWrite, GITHUB_API_HOST],
    ] as const)
      expect(
        evaluate([studioBuildPolicy], {
          ...base,
          tool,
          capability,
          grantedCapabilities: [capability],
          targetDomain,
        }).decision,
        tool,
      ).toBe("deny");
  });

  it("keeps public builds at zero spend and on public-demo providers", () => {
    expect(evaluate([studioBuildPolicy], { ...base, spentRunMicroUsd: 1 }).decision).toBe("deny");
    expect(
      evaluate([studioBuildPolicy], {
        ...base,
        provider: { id: "nvidia", terms: "evaluation-only" },
      }).decision,
    ).toBe("deny");
    expect(
      evaluate(studioBuildPolicies("owner"), {
        ...base,
        provider: { id: "nvidia", terms: "evaluation-only" },
      }).decision,
    ).toBe("allow");
  });
});

describe("studio ship policies", () => {
  it("treats publishing as a side effect, so the baseline always asks for approval", () => {
    expect(SIDE_EFFECT_CAPABILITIES).toContain(CAPABILITIES.sitePublish);
    expect(evaluate([defaultPolicy], publish).decision).toBe("deny");
  });

  it("denies share links and pull requests to anonymous guests outright", () => {
    expect(evaluate([studioShipGuestPolicy], publish).decision).toBe("deny");
    expect(evaluate([studioShipGuestPolicy], openPr).decision).toBe("deny");
    expect(studioShipPolicies("public-demo", false)).toEqual([studioShipGuestPolicy]);
  });

  it("requires approval for a connected visitor and for the owner, never a plain allow", () => {
    for (const policy of [studioShipConnectedPolicy, studioShipOwnerPolicy]) {
      expect(evaluate([policy], publish).decision).toBe("require_approval");
      expect(evaluate([policy], openPr).decision).toBe("require_approval");
    }
    expect(studioShipPolicies("public-demo", true)).toEqual([studioShipConnectedPolicy]);
    expect(studioShipPolicies("owner", false)).toEqual([studioShipOwnerPolicy]);
  });

  it("never lets a pull request reach a host other than the GitHub API", () => {
    expect(
      evaluate([studioShipConnectedPolicy], { ...openPr, targetDomain: "attacker.example" })
        .decision,
    ).toBe("deny");
    expect(
      evaluate([studioShipConnectedPolicy], { ...openPr, targetDomain: undefined }).decision,
    ).toBe("deny");
  });

  it("gives ship runs no fetch, sandbox or connector capability", () => {
    for (const capability of [
      CAPABILITIES.webFetch,
      CAPABILITIES.sandboxExec,
      CAPABILITIES.connectorWrite,
    ])
      expect(
        evaluate([studioShipConnectedPolicy], {
          ...base,
          tool: "anything",
          capability,
          grantedCapabilities: [capability],
          targetDomain: "example.com",
        }).decision,
        capability,
      ).toBe("deny");
  });
});
