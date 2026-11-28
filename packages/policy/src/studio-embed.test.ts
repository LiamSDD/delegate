import { describe, expect, it } from "vitest";

import { CAPABILITIES, GITHUB_API_HOST, GITHUB_OPEN_PR_TOOL } from "./defaults";
import { evaluate } from "./engine";
import {
  STUDIO_EMBED_ACTIVATE_TOOL,
  STUDIO_PUBLIC_PUBLISH_TOOL,
  STUDIO_PUBLISH_TOOL,
  studioEmbedPolicies,
  studioEmbedPolicy,
} from "./studio";
import { type PolicyContext } from "./types";

const call = (
  tool: string,
  capability: PolicyContext["capability"],
  estimatedCostMicroUsd = 0,
  targetDomain?: string,
): PolicyContext => ({
  workspaceId: "ws_1",
  runId: "run_1",
  stepId: "approve",
  actor: { type: "system", id: "studio-embed" },
  tool,
  capability,
  grantedCapabilities: [capability],
  argsSummary: "embed",
  targetDomain,
  dataClassification: "public",
  provider: undefined,
  estimatedCostMicroUsd,
  spentRunMicroUsd: 0,
  spentDayMicroUsd: 0,
});

describe("studio-embed policy", () => {
  it("always asks before an embed goes live and allows no other side effect or spend", () => {
    expect(studioEmbedPolicy.id).toBe("studio-embed");
    expect(
      evaluate([studioEmbedPolicy], call(STUDIO_EMBED_ACTIVATE_TOOL, CAPABILITIES.sitePublish))
        .decision,
    ).toBe("require_approval");
    for (const denied of [
      call(STUDIO_PUBLISH_TOOL, CAPABILITIES.sitePublish),
      call(STUDIO_PUBLIC_PUBLISH_TOOL, CAPABILITIES.sitePublish),
      call(GITHUB_OPEN_PR_TOOL, CAPABILITIES.repoWrite, 0, GITHUB_API_HOST),
      call("run", CAPABILITIES.sandboxExec),
      call("fetch", CAPABILITIES.webFetch, 0, "example.com"),
      call(STUDIO_EMBED_ACTIVATE_TOOL, CAPABILITIES.sitePublish, 1),
    ])
      expect(evaluate([studioEmbedPolicy], denied).decision, denied.tool).toBe("deny");
  });

  it("is the same for every audience", () => {
    expect(studioEmbedPolicies("public-demo")).toEqual([studioEmbedPolicy]);
    expect(studioEmbedPolicies("owner")).toEqual([studioEmbedPolicy]);
  });
});
