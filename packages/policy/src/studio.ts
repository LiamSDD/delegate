import { CAPABILITIES, GITHUB_API_HOST, GITHUB_OPEN_PR_TOOL } from "./defaults";
import { PolicySchema, type Policy } from "./types";

export const STUDIO_PUBLISH_TOOL = "studio.publish";

const zeroSpend = {
  id: "zero-spend",
  kind: "spend_cap",
  perRunMicroUsd: 0,
  perDayMicroUsd: 0,
  onExceed: "deny",
} as const;

const ownerSpend = {
  id: "owner-spend-cap",
  kind: "spend_cap",
  perRunMicroUsd: 2_000_000,
  perDayMicroUsd: 10_000_000,
  onExceed: "deny",
} as const;

const publicProviders = {
  id: "public-demo-providers",
  kind: "provider_terms",
  allowed: ["public-demo-ok", "local-only", "byok"],
} as const;

const noConfidentialData = {
  id: "no-confidential-data",
  kind: "classification",
  classifications: ["confidential", "restricted"],
  forbiddenTools: ["*"],
} as const;

export const studioBuildPolicy: Policy = PolicySchema.parse({
  id: "studio-build",
  name: "Studio builds and changes",
  description:
    "Studio builder agents fill typed slots and nothing else: the only capability is writing artifacts. No outbound requests, no sandbox, no side effects, keyless public-demo providers, no spend.",
  rules: [
    {
      id: "artifact-only-capabilities",
      kind: "capability_allowlist",
      capabilities: [CAPABILITIES.artifactWrite],
    },
    zeroSpend,
    publicProviders,
    noConfidentialData,
  ],
});

export const studioBuildOwnerPolicy: Policy = PolicySchema.parse({
  id: "studio-build-owner",
  name: "Studio builds and changes for the owner",
  description:
    "Owner-run Studio builds and evaluations: the same artifact-only capability as the public policy, any configured provider, and a spend cap for bring-your-own-key models.",
  rules: [
    {
      id: "artifact-only-capabilities",
      kind: "capability_allowlist",
      capabilities: [CAPABILITIES.artifactWrite],
    },
    ownerSpend,
    noConfidentialData,
  ],
});

export const studioShipGuestPolicy: Policy = PolicySchema.parse({
  id: "studio-ship-guest",
  name: "Studio shipping for guests",
  description:
    "Anonymous guests can download and open their project elsewhere, which needs no policy decision. Publishing a share link and opening a pull request are denied outright: a public page needs an accountable author.",
  rules: [
    {
      id: "artifact-only-capabilities",
      kind: "capability_allowlist",
      capabilities: [CAPABILITIES.artifactWrite],
    },
    {
      id: "no-publishing",
      kind: "deny_tools",
      tools: [STUDIO_PUBLISH_TOOL, GITHUB_OPEN_PR_TOOL],
    },
    zeroSpend,
    noConfidentialData,
  ],
});

const shipCapabilities = [
  CAPABILITIES.artifactWrite,
  CAPABILITIES.sitePublish,
  CAPABILITIES.repoWrite,
];

const githubOnly = {
  id: "github-api-only",
  kind: "egress_allowlist",
  capabilities: [CAPABILITIES.repoWrite],
  domains: [GITHUB_API_HOST],
} as const;

const shipApproval = {
  id: "ship-approval",
  kind: "require_approval",
  tools: [STUDIO_PUBLISH_TOOL, GITHUB_OPEN_PR_TOOL],
} as const;

export const studioShipConnectedPolicy: Policy = PolicySchema.parse({
  id: "studio-ship-connected",
  name: "Studio shipping for a visitor with a connected GitHub account",
  description:
    "A visitor who connected GitHub may publish an unlisted share link or open a pull request on a repository their installation covers, always after a human approves the exact bytes; pull requests reach only the GitHub API; no spend.",
  rules: [
    { id: "ship-capabilities", kind: "capability_allowlist", capabilities: shipCapabilities },
    githubOnly,
    shipApproval,
    zeroSpend,
    noConfidentialData,
  ],
});

export const studioShipOwnerPolicy: Policy = PolicySchema.parse({
  id: "studio-ship-owner",
  name: "Studio shipping for the owner",
  description:
    "Owner Studio shipping: share links and pull requests, always after human approval of the exact bytes; pull requests reach only the GitHub API; spend cap for bring-your-own-key models.",
  rules: [
    { id: "ship-capabilities", kind: "capability_allowlist", capabilities: shipCapabilities },
    githubOnly,
    shipApproval,
    ownerSpend,
    noConfidentialData,
  ],
});

export type StudioAudience = "public-demo" | "owner";

export function studioBuildPolicies(audience: StudioAudience): Policy[] {
  return [audience === "owner" ? studioBuildOwnerPolicy : studioBuildPolicy];
}

export function studioShipPolicies(audience: StudioAudience, connected: boolean): Policy[] {
  if (audience === "owner") return [studioShipOwnerPolicy];
  return [connected ? studioShipConnectedPolicy : studioShipGuestPolicy];
}
