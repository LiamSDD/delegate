import { describe, expect, it } from "vitest";

import { CAPABILITIES, GITHUB_API_HOST, GITHUB_OPEN_PR_TOOL } from "./defaults";
import { evaluate } from "./engine";
import {
  STUDIO_PUBLIC_PUBLISH_TOOL,
  STUDIO_PUBLISH_TOOL,
  studioCodePolicies,
  studioCodePolicy,
  studioCodeShipConnectedPolicy,
  studioCodeShipGuestPolicy,
  studioCodeShipOwnerPolicy,
  studioCodeShipPolicies,
  studioPublicOwnerPolicy,
  studioPublicPolicies,
  studioPublicPolicy,
} from "./studio";
import { type PolicyContext } from "./types";

const base: PolicyContext = {
  workspaceId: "ws_1",
  runId: "run_1",
  stepId: "verify",
  actor: { type: "agent", id: "a_1" },
  tool: "run",
  capability: CAPABILITIES.sandboxExec,
  grantedCapabilities: [CAPABILITIES.sandboxExec],
  argsSummary: "npm run build",
  targetDomain: undefined,
  dataClassification: "public",
  provider: { id: "nvidia", terms: "public-demo-ok" },
  estimatedCostMicroUsd: 0,
  spentRunMicroUsd: 0,
  spentDayMicroUsd: 0,
};

const call = (
  tool: string,
  capability: PolicyContext["capability"],
  targetDomain?: string,
): PolicyContext => ({
  ...base,
  actor: { type: "system", id: "studio" },
  tool,
  capability,
  grantedCapabilities: [capability],
  targetDomain,
  provider: undefined,
});

const openPr = call(GITHUB_OPEN_PR_TOOL, CAPABILITIES.repoWrite, GITHUB_API_HOST);
const share = call(STUDIO_PUBLISH_TOOL, CAPABILITIES.sitePublish);
const publicLink = call(STUDIO_PUBLIC_PUBLISH_TOOL, CAPABILITIES.sitePublish);

describe("studio code tier policy", () => {
  it("runs generated code only through sandbox capabilities and publishes nothing", () => {
    expect(evaluate([studioCodePolicy], base).decision).toBe("allow");
    expect(
      evaluate([studioCodePolicy], {
        ...base,
        tool: "write_artifact",
        capability: CAPABILITIES.artifactWrite,
        grantedCapabilities: [CAPABILITIES.artifactWrite],
      }).decision,
    ).toBe("allow");
    for (const context of [
      openPr,
      share,
      publicLink,
      call("fetch_page", CAPABILITIES.webFetch, "example.com"),
      call("connector", CAPABILITIES.connectorWrite),
    ])
      expect(evaluate([studioCodePolicy], context).decision, context.tool).toBe("deny");
  });

  it("keeps public code builds at zero spend on public-demo providers", () => {
    expect(evaluate([studioCodePolicy], { ...base, spentRunMicroUsd: 1 }).decision).toBe("deny");
    expect(
      evaluate(studioCodePolicies("public-demo"), {
        ...base,
        provider: { id: "nvidia", terms: "evaluation-only" },
      }).decision,
    ).toBe("deny");
  });
});

describe("going live with a code project", () => {
  it("is denied to guests and needs an approval with a connected account", () => {
    expect(evaluate([studioCodeShipGuestPolicy], openPr).decision).toBe("deny");
    for (const policy of [studioCodeShipConnectedPolicy, studioCodeShipOwnerPolicy]) {
      expect(evaluate([policy], openPr).decision).toBe("require_approval");
      expect(evaluate([policy], { ...openPr, targetDomain: "attacker.example" }).decision).toBe(
        "deny",
      );
      expect(evaluate([policy], share).decision).toBe("deny");
      expect(evaluate([policy], publicLink).decision).toBe("deny");
      expect(evaluate([policy], base).decision).toBe("deny");
    }
    expect(studioCodeShipPolicies("public-demo", false)).toEqual([studioCodeShipGuestPolicy]);
    expect(studioCodeShipPolicies("public-demo", true)).toEqual([studioCodeShipConnectedPolicy]);
  });
});

describe("public links for guests", () => {
  it("always ask the guest to approve, and allow no other side effect", () => {
    for (const policy of [studioPublicPolicy, studioPublicOwnerPolicy]) {
      expect(evaluate([policy], publicLink).decision).toBe("require_approval");
      expect(evaluate([policy], share).decision).toBe("deny");
      expect(evaluate([policy], openPr).decision).toBe("deny");
      expect(evaluate([policy], base).decision).toBe("deny");
    }
    expect(studioPublicPolicies("public-demo")).toEqual([studioPublicPolicy]);
  });
});
