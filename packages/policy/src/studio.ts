import {
  CAPABILITIES,
  GITHUB_API_HOST,
  GITHUB_OPEN_PR_TOOL,
  SANDBOX_CAPABILITIES,
} from "./defaults";
import { PolicySchema, type Policy } from "./types";

export const STUDIO_PUBLISH_TOOL = "studio.publish";
export const STUDIO_PUBLIC_PUBLISH_TOOL = "studio.publish_public";
export const STUDIO_EMBED_ACTIVATE_TOOL = "studio.activate_embed";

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
    "Studio builder agents fill typed slots and nothing else: the only capability is writing artifacts. No outbound requests, no sandbox, no side effects, keyless providers whose terms allow public use, no spend.",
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
  name: "Studio shipping before GitHub is connected",
  description:
    "Anyone can download a project and open it elsewhere, which needs no policy decision, and publish a public link on the separate public origin under its own policy. A share link on Delegate's own address and a pull request need a connected GitHub account (an accountable author, repository access), so they are denied until one is connected.",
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

const codeCapabilities = [...SANDBOX_CAPABILITIES, CAPABILITIES.artifactWrite];

export const studioCodePolicy: Policy = PolicySchema.parse({
  id: "studio-code",
  name: "Studio code tier builds (experimental)",
  description:
    "Code tier builder agents write project files as artifacts, and the generated project is installed, type-checked, built and tested only inside an isolated sandbox with install scripts disabled. Nothing generated runs in Delegate's own functions; no side effects, keyless providers whose terms allow public use, no spend.",
  rules: [
    { id: "code-capabilities", kind: "capability_allowlist", capabilities: codeCapabilities },
    {
      id: "no-publishing",
      kind: "deny_tools",
      tools: [STUDIO_PUBLISH_TOOL, STUDIO_PUBLIC_PUBLISH_TOOL, GITHUB_OPEN_PR_TOOL],
    },
    zeroSpend,
    publicProviders,
    noConfidentialData,
  ],
});

export const studioCodeOwnerPolicy: Policy = PolicySchema.parse({
  id: "studio-code-owner",
  name: "Studio code tier builds for the owner",
  description:
    "Owner code tier builds and evaluations: the same sandbox-only capabilities as the public policy, any configured provider, and a spend cap for bring-your-own-key models.",
  rules: [
    { id: "code-capabilities", kind: "capability_allowlist", capabilities: codeCapabilities },
    {
      id: "no-publishing",
      kind: "deny_tools",
      tools: [STUDIO_PUBLISH_TOOL, STUDIO_PUBLIC_PUBLISH_TOOL, GITHUB_OPEN_PR_TOOL],
    },
    ownerSpend,
    noConfidentialData,
  ],
});

export const studioCodeShipGuestPolicy: Policy = PolicySchema.parse({
  id: "studio-code-ship-guest",
  name: "Going live with a code project before GitHub is connected",
  description:
    "Anyone can download a code project. Opening a pull request needs repository access through a connected GitHub account, so it is denied until one is connected; Delegate never hosts code projects publicly.",
  rules: [
    {
      id: "artifact-only-capabilities",
      kind: "capability_allowlist",
      capabilities: [CAPABILITIES.artifactWrite],
    },
    {
      id: "no-pull-requests",
      kind: "deny_tools",
      tools: [GITHUB_OPEN_PR_TOOL, STUDIO_PUBLISH_TOOL, STUDIO_PUBLIC_PUBLISH_TOOL],
    },
    zeroSpend,
    noConfidentialData,
  ],
});

const codeShipRules = [
  {
    id: "code-ship-capabilities",
    kind: "capability_allowlist",
    capabilities: [CAPABILITIES.artifactWrite, CAPABILITIES.repoWrite],
  },
  githubOnly,
  { id: "code-ship-approval", kind: "require_approval", tools: [GITHUB_OPEN_PR_TOOL] },
  {
    id: "no-hosting",
    kind: "deny_tools",
    tools: [STUDIO_PUBLISH_TOOL, STUDIO_PUBLIC_PUBLISH_TOOL],
  },
] as const;

export const studioCodeShipConnectedPolicy: Policy = PolicySchema.parse({
  id: "studio-code-ship-connected",
  name: "Going live with a code project, with a connected GitHub account",
  description:
    "Opens one pull request with the approved source files on a repository the visitor's own GitHub installation covers, always after a human approves the exact files; reaches only the GitHub API; Delegate holds none of the visitor's deployment secrets; no spend.",
  rules: [...codeShipRules, zeroSpend, noConfidentialData],
});

export const studioCodeShipOwnerPolicy: Policy = PolicySchema.parse({
  id: "studio-code-ship-owner",
  name: "Going live with a code project, for the owner",
  description:
    "Owner pull requests of approved code projects, always after human approval of the exact files; reaches only the GitHub API; spend cap for bring-your-own-key models.",
  rules: [...codeShipRules, ownerSpend, noConfidentialData],
});

const publicRules = [
  {
    id: "public-capabilities",
    kind: "capability_allowlist",
    capabilities: [CAPABILITIES.artifactWrite, CAPABILITIES.sitePublish],
  },
  { id: "public-approval", kind: "require_approval", tools: [STUDIO_PUBLIC_PUBLISH_TOOL] },
  {
    id: "no-other-side-effects",
    kind: "deny_tools",
    tools: [STUDIO_PUBLISH_TOOL, GITHUB_OPEN_PR_TOOL],
  },
] as const;

export const studioPublicPolicy: Policy = PolicySchema.parse({
  id: "studio-public",
  name: "Public links on the separate public origin",
  description:
    "Any visitor may publish a kit-built static page to the separate public origin for 72 hours, only after the automatic safety scan passes and the author approves the exact bytes; nothing else is published and nothing is spent.",
  rules: [...publicRules, zeroSpend, noConfidentialData],
});

export const studioPublicOwnerPolicy: Policy = PolicySchema.parse({
  id: "studio-public-owner",
  name: "Public links on the separate public origin, for the owner",
  description:
    "Owner public links under the same scan and approval as every visitor; spend cap for bring-your-own-key models.",
  rules: [...publicRules, ownerSpend, noConfidentialData],
});

export const studioEmbedPolicy: Policy = PolicySchema.parse({
  id: "studio-embed",
  name: "Embeds of static builds on the separate public origin",
  description:
    "A visitor may serve a scanned static build inside frames on the sites they list, only after a person approves the exact bytes; nothing else is published, no other capability is used and nothing is spent.",
  rules: [
    {
      id: "embed-capabilities",
      kind: "capability_allowlist",
      capabilities: [CAPABILITIES.artifactWrite, CAPABILITIES.sitePublish],
    },
    { id: "embed-approval", kind: "require_approval", tools: [STUDIO_EMBED_ACTIVATE_TOOL] },
    {
      id: "no-other-side-effects",
      kind: "deny_tools",
      tools: [STUDIO_PUBLISH_TOOL, STUDIO_PUBLIC_PUBLISH_TOOL, GITHUB_OPEN_PR_TOOL],
    },
    zeroSpend,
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

export function studioCodePolicies(audience: StudioAudience): Policy[] {
  return [audience === "owner" ? studioCodeOwnerPolicy : studioCodePolicy];
}

export function studioCodeShipPolicies(audience: StudioAudience, connected: boolean): Policy[] {
  if (audience === "owner") return [studioCodeShipOwnerPolicy];
  return [connected ? studioCodeShipConnectedPolicy : studioCodeShipGuestPolicy];
}

export function studioPublicPolicies(audience: StudioAudience): Policy[] {
  return [audience === "owner" ? studioPublicOwnerPolicy : studioPublicPolicy];
}

export function studioEmbedPolicies(_audience: StudioAudience): Policy[] {
  return [studioEmbedPolicy];
}

export const BUILD_START_CHILD_TOOL = "build.start_child";

export const buildBatchPolicy: Policy = PolicySchema.parse({
  id: "build-batch",
  name: "Build all: one queued code build per suggestion",
  description:
    "The parent run of a Build all. It queues the chosen suggestions and starts one code-tier child run for each, and every child runs under its own code-tier policy. The batch itself writes only its report artifact: no model calls of its own, no sandbox, no outbound requests, no publishing, no pull requests and no spend. Starting a child is a system action with no model provider, so provider terms are enforced by each child's own policy.",
  rules: [
    {
      id: "artifact-only-capabilities",
      kind: "capability_allowlist",
      capabilities: [CAPABILITIES.artifactWrite],
    },
    {
      id: "no-publishing",
      kind: "deny_tools",
      tools: [STUDIO_PUBLISH_TOOL, STUDIO_PUBLIC_PUBLISH_TOOL, GITHUB_OPEN_PR_TOOL],
    },
    zeroSpend,
    noConfidentialData,
  ],
});

export function buildBatchPolicies(_audience: StudioAudience): Policy[] {
  return [buildBatchPolicy];
}
