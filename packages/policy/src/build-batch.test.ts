import { describe, expect, it } from "vitest";

import { CAPABILITIES, GITHUB_API_HOST, GITHUB_OPEN_PR_TOOL } from "./defaults";
import { evaluate } from "./engine";
import {
  BUILD_START_CHILD_TOOL,
  buildBatchPolicies,
  buildBatchPolicy,
  STUDIO_PUBLIC_PUBLISH_TOOL,
  STUDIO_PUBLISH_TOOL,
} from "./studio";
import { type PolicyContext } from "./types";

const base: PolicyContext = {
  workspaceId: "ws_1",
  runId: "run_1",
  stepId: "dispatch",
  actor: { type: "system", id: "build-batch" },
  tool: BUILD_START_CHILD_TOOL,
  capability: CAPABILITIES.artifactWrite,
  grantedCapabilities: [CAPABILITIES.artifactWrite],
  argsSummary: "start one code build",
  targetDomain: undefined,
  dataClassification: "public",
  provider: undefined,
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
  tool,
  capability,
  grantedCapabilities: [capability],
  targetDomain,
});

describe("build-batch policy", () => {
  it("starts child builds and writes its report, nothing else", () => {
    expect(evaluate([buildBatchPolicy], base).decision).toBe("allow");
    for (const context of [
      call(GITHUB_OPEN_PR_TOOL, CAPABILITIES.repoWrite, GITHUB_API_HOST),
      call(STUDIO_PUBLISH_TOOL, CAPABILITIES.sitePublish),
      call(STUDIO_PUBLIC_PUBLISH_TOOL, CAPABILITIES.sitePublish),
      call("run", CAPABILITIES.sandboxExec),
      call("fetch_page", CAPABILITIES.webFetch, "example.com"),
      call("connector", CAPABILITIES.connectorWrite),
    ])
      expect(evaluate([buildBatchPolicy], context).decision, context.tool).toBe("deny");
  });

  it("spends none of Delegate's money for any audience", () => {
    expect(evaluate([buildBatchPolicy], { ...base, spentRunMicroUsd: 1 }).decision).toBe("deny");
    expect(buildBatchPolicies("public-demo")).toEqual([buildBatchPolicy]);
    expect(buildBatchPolicies("owner")).toEqual([buildBatchPolicy]);
  });
});
