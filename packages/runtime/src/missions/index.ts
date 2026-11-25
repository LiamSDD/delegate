import { CAPABILITIES } from "@delegate/policy";
import {
  STUDIO_ARTIFACT_KINDS,
  StudioInputSchema,
  StudioShipInputSchema,
  StudioShipResultSchema,
  StudioVersionArtifactSchema,
} from "@delegate/studio";

import { AutomationAuditInputSchema } from "./automation-audit/input";
import { AutomationAuditSchema } from "./automation-audit/schema";
import { BuildAgentInputSchema } from "./build-agent/input";
import { ASSISTANT_KIND, AssistantArtifactSchema } from "./build-agent/schema";
import { CompanyXrayBriefSchema } from "./company-xray/brief";
import { CompanyXrayInputSchema } from "./company-xray/input";
import { XRAY_PLAN } from "./company-xray/plan";
import { ShipAPrInputSchema } from "./ship-a-pr/input";
import { SHIP_CAPABILITIES } from "./ship-a-pr/plan";
import { SHIP_RESULT_KIND, ShipResultSchema } from "./ship-a-pr/schema";
import { CustomGoalInputSchema } from "./custom-goal/input";
import { GOAL_BRIEF_KIND, GoalBriefSchema } from "./custom-goal/schema";
import { RepoXrayInputSchema } from "./repo-xray/input";
import { REPO_PLAN } from "./repo-xray/plan";
import { REPO_XRAY_KIND, RepoXraySchema } from "./repo-xray/schema";
import { STUDIO_CAPABILITIES } from "./studio/plan";
import { STUDIO_SHIP_CAPABILITIES } from "./studio-ship/plan";

export const MISSIONS = {
  "company-xray": {
    id: "company-xray",
    title: "Company X-ray",
    description:
      "A cited brief on any company from its public, keyless footprint: offering, customers, market, competitors, positioning, recent news, SWOT and tech-stack signals. Every claim cites a fetched source and is checked by the critic; sections without evidence say so.",
    inputSchema: CompanyXrayInputSchema,
    deliverableSchema: CompanyXrayBriefSchema,
    deliverableKind: "company-xray-brief",
    capabilities: [...new Set(XRAY_PLAN.flatMap((step) => step.capabilities))],
  },
  "automation-audit": {
    id: "automation-audit",
    title: "AI Automation Audit",
    description:
      "5–8 workflows specific to this company that AI agents could automate, ranked by estimated €/month from an explicit ROI model (frequency × minutes × people × adoption). Every opportunity cites evidence about this company; generic ideas are rejected in code.",
    inputSchema: AutomationAuditInputSchema,
    deliverableSchema: AutomationAuditSchema,
    deliverableKind: "automation-audit",
    capabilities: [CAPABILITIES.webFetch, CAPABILITIES.artifactWrite],
  },
  "build-agent": {
    id: "build-agent",
    title: "Build-an-Agent",
    description:
      "Turns an automation opportunity into a working assistant trained on the company's own public website: polite same-domain crawl, hybrid retrieval (full-text, plus embeddings when available) with reranking, cited answers that refuse when the site is silent, an auto-generated eval set with a self-evaluation score, and a gaps report.",
    inputSchema: BuildAgentInputSchema,
    deliverableSchema: AssistantArtifactSchema,
    deliverableKind: ASSISTANT_KIND,
    capabilities: [CAPABILITIES.webFetch, CAPABILITIES.artifactWrite],
  },
  "ship-a-pr": {
    id: "ship-a-pr",
    title: "Ship-a-PR",
    description:
      "Implements one Repo X-ray improvement in an isolated sandbox with the Engineer (read, write and run only inside the repository), runs the repository's own tests and lint before and after, and after human approval opens a pull request through the GitHub App on an authorised repository, or hands over a patch and test report.",
    inputSchema: ShipAPrInputSchema,
    deliverableSchema: ShipResultSchema,
    deliverableKind: SHIP_RESULT_KIND,
    capabilities: [...SHIP_CAPABILITIES],
  },
  "custom-goal": {
    id: "custom-goal",
    title: "Custom goal",
    description:
      "Any goal in plain language. The planner composes a 3–8 step plan from the existing research, reading, synthesis and critic steps; a company or domain named in the goal is resolved (typed domain, else Wikidata). Deliverable: a cited goal brief with findings by workstream, a ranked action plan mapped to follow-up missions, and risks.",
    inputSchema: CustomGoalInputSchema,
    deliverableSchema: GoalBriefSchema,
    deliverableKind: GOAL_BRIEF_KIND,
    capabilities: [
      CAPABILITIES.webFetch,
      CAPABILITIES.artifactWrite,
      CAPABILITIES.connectorRead,
      CAPABILITIES.connectorWrite,
    ],
  },
  "repo-xray": {
    id: "repo-xray",
    title: "Repo X-ray",
    description:
      "Architecture map, module responsibilities, onboarding guide, dependency and security hotspots, test-coverage gaps and 5–8 ranked, testable improvements for a public GitHub repository. The repository is fetched once as a tarball, analysed in code first, its documentation read in quarantine, and every claim cites path:line ranges the critic verifies against the stored snapshot.",
    inputSchema: RepoXrayInputSchema,
    deliverableSchema: RepoXraySchema,
    deliverableKind: REPO_XRAY_KIND,
    capabilities: [...new Set(REPO_PLAN.flatMap((step) => step.capabilities))],
  },
  studio: {
    id: "studio",
    title: "Studio",
    description:
      "Turns a description into a working website or browser-only web app, or changes one by request. Models never write files: they choose blocks from a vetted kit and fill typed slots one block at a time, a compiler assembles the output, and deterministic checks run on the exact bytes. Every build or change is one immutable version; blocks no model could write keep a labelled default.",
    inputSchema: StudioInputSchema,
    deliverableSchema: StudioVersionArtifactSchema,
    deliverableKind: STUDIO_ARTIFACT_KINDS.version,
    capabilities: [...STUDIO_CAPABILITIES],
  },
  "studio-ship": {
    id: "studio-ship",
    title: "Studio ship",
    description:
      "Ships one Studio version as an unlisted share link or a pull request on a connected GitHub repository. The version is recompiled, checked by the publish gate in code, and shipped only after a human approves the exact bytes, pinned by SHA-256. Anonymous guests cannot publish.",
    inputSchema: StudioShipInputSchema,
    deliverableSchema: StudioShipResultSchema,
    deliverableKind: STUDIO_ARTIFACT_KINDS.shipResult,
    capabilities: [...STUDIO_SHIP_CAPABILITIES],
  },
} as const;

export type MissionId = keyof typeof MISSIONS;
export const MISSION_IDS = Object.keys(MISSIONS) as MissionId[];

export * from "./company-xray";
export * from "./automation-audit";
export * from "./next-actions";
export * from "./build-agent";
export * from "./ship-a-pr";
export * from "./custom-goal";
export * from "./autopilot";
export * from "./repo-xray";
export * from "./studio";
export * from "./studio-ship";
