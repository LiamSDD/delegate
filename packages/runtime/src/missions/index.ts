import { CAPABILITIES } from "@delegate/policy";
import {
  CodeVersionArtifactSchema,
  DeployHandoffSchema,
  PublicLinkResultSchema,
  STUDIO_ARTIFACT_KINDS,
  StudioCodeInputSchema,
  StudioCodeShipInputSchema,
  StudioInputSchema,
  StudioPublicInputSchema,
  StudioEmbedInputSchema,
  StudioEmbedResultSchema,
  StudioShipInputSchema,
  StudioShipResultSchema,
  StudioVersionArtifactSchema,
} from "@delegate/studio";

import { AutomationAuditInputSchema } from "./automation-audit/input";
import { AutomationAuditSchema } from "./automation-audit/schema";
import { BuildAgentInputSchema } from "./build-agent/input";
import { BUILD_BATCH_CAPABILITIES } from "./build-batch/plan";
import {
  BUILD_BATCH_REPORT_KIND,
  BuildBatchInputSchema,
  BuildBatchReportSchema,
} from "./build-batch/schema";
import { ASSISTANT_KIND, AssistantArtifactSchema } from "./build-agent/schema";
import { CompanyXrayBriefSchema } from "./company-xray/brief";
import { CompanyXrayInputSchema } from "./company-xray/input";
import { XRAY_PLAN } from "./company-xray/plan";
import { ShipAPrInputSchema } from "./ship-a-pr/input";
import { SHIP_CAPABILITIES } from "./ship-a-pr/plan";
import { SHIP_RESULT_KIND, ShipResultSchema } from "./ship-a-pr/schema";
import { CustomAgentInputSchema } from "./custom-agent/input";
import { CUSTOM_AGENT_CAPABILITIES } from "./custom-agent/plan";
import { AGENT_REPLY_KIND, AgentReplySchema } from "./custom-agent/schema";
import { CustomGoalInputSchema } from "./custom-goal/input";
import { GOAL_BRIEF_KIND, GoalBriefSchema } from "./custom-goal/schema";
import { RepoXrayInputSchema } from "./repo-xray/input";
import { REPO_PLAN } from "./repo-xray/plan";
import { REPO_XRAY_KIND, RepoXraySchema } from "./repo-xray/schema";
import { STUDIO_CAPABILITIES } from "./studio/plan";
import { STUDIO_SHIP_CAPABILITIES } from "./studio-ship/plan";
import { STUDIO_CODE_CAPABILITIES } from "./studio-code/plan";
import { STUDIO_CODE_SHIP_CAPABILITIES } from "./studio-code-ship/plan";
import { STUDIO_PUBLIC_CAPABILITIES } from "./studio-public/plan";
import { STUDIO_EMBED_CAPABILITIES } from "./studio-embed/plan";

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
  "custom-agent": {
    id: "custom-agent",
    title: "Saved agent",
    description:
      "Answers one message as an agent saved in this workspace: its author's instructions, knowledge and tools, under a policy built from exactly those tools. Connector and web output is read through the quarantined reader; connector writes and child missions wait for a human approval or are denied, as the agent says.",
    inputSchema: CustomAgentInputSchema,
    deliverableSchema: AgentReplySchema,
    deliverableKind: AGENT_REPLY_KIND,
    capabilities: [...CUSTOM_AGENT_CAPABILITIES],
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
  "studio-code": {
    id: "studio-code",
    title: "Studio code tier",
    description:
      "Experimental. Writes a full project from a vetted, pinned template (Vite and React, or Next.js), one small file per model call, and verifies it by installing, type-checking, building and testing it in an isolated sandbox with install scripts disabled, with a fix loop on the compiler and test output. Generated code never runs in Delegate's own functions. The kit stays the default and the fallback.",
    inputSchema: StudioCodeInputSchema,
    deliverableSchema: CodeVersionArtifactSchema,
    deliverableKind: STUDIO_ARTIFACT_KINDS.codeVersion,
    capabilities: [...STUDIO_CODE_CAPABILITIES],
  },
  "studio-code-ship": {
    id: "studio-code-ship",
    title: "Studio code go-live",
    description:
      "Opens one pull request with an approved code project on the visitor's own GitHub repository and hands over a Deploy to Vercel link with the environment variable names to set in their own accounts. Delegate never holds their secrets or their users' data. Anonymous guests cannot open a pull request.",
    inputSchema: StudioCodeShipInputSchema,
    deliverableSchema: DeployHandoffSchema,
    deliverableKind: STUDIO_ARTIFACT_KINDS.deployHandoff,
    capabilities: [...STUDIO_CODE_SHIP_CAPABILITIES],
  },
  "studio-public": {
    id: "studio-public",
    title: "Studio public link",
    description:
      "Publishes a kit-built static page as a 72-hour public link on a separate origin, never on Delegate's own domain, after an automatic safety scan and the author's approval of the exact bytes. The page carries a persistent user-generated banner, is not indexed and can be reported.",
    inputSchema: StudioPublicInputSchema,
    deliverableSchema: PublicLinkResultSchema,
    deliverableKind: STUDIO_ARTIFACT_KINDS.publicLink,
    capabilities: [...STUDIO_PUBLIC_CAPABILITIES],
  },
  "studio-embed": {
    id: "studio-embed",
    title: "Studio embed",
    description:
      "Serves a static build (a kit page or a Vite app) inside frames on the sites its owner lists, from the separate public origin, after an automatic safety scan of the exact files and a person's approval of those bytes. Server builds are embedded from the owner's own deployment and never served by Delegate.",
    inputSchema: StudioEmbedInputSchema,
    deliverableSchema: StudioEmbedResultSchema,
    deliverableKind: STUDIO_ARTIFACT_KINDS.embedResult,
    capabilities: [...STUDIO_EMBED_CAPABILITIES],
  },
  "build-batch": {
    id: "build-batch",
    title: "Build all",
    description:
      "Experimental. Starts one Studio code-tier build per chosen suggestion (at most eight), each as its own run with its own sandbox checks. Items are queued with durable positions and start in order as build slots free up; an item that cannot start yet waits instead of failing, and one still waiting after 24 hours expires. The batch only tracks its children: it calls no model and publishes nothing.",
    inputSchema: BuildBatchInputSchema,
    deliverableSchema: BuildBatchReportSchema,
    deliverableKind: BUILD_BATCH_REPORT_KIND,
    capabilities: [...BUILD_BATCH_CAPABILITIES],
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
export * from "./custom-agent";
export * from "./autopilot";
export * from "./repo-xray";
export * from "./studio";
export * from "./studio-ship";
export * from "./studio-code";
export * from "./studio-code-ship";
export * from "./studio-public";
export * from "./studio-embed";
export * from "./build-batch";
