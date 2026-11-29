import { z } from "zod";

export const STUDIO_MISSION_ID = "studio" as const;
export const STUDIO_SHIP_MISSION_ID = "studio-ship" as const;
export const STUDIO_MISSION_IDS = [STUDIO_MISSION_ID, STUDIO_SHIP_MISSION_ID] as const;
export const STUDIO_CODE_MISSION_ID = "studio-code" as const;
export const STUDIO_CODE_SHIP_MISSION_ID = "studio-code-ship" as const;
export const STUDIO_PUBLIC_MISSION_ID = "studio-public" as const;
export const STUDIO_AMENDMENT_MISSION_IDS = [
  STUDIO_CODE_MISSION_ID,
  STUDIO_CODE_SHIP_MISSION_ID,
  STUDIO_PUBLIC_MISSION_ID,
] as const;
export type StudioAmendmentMissionId = (typeof STUDIO_AMENDMENT_MISSION_IDS)[number];
export type StudioMissionId = (typeof STUDIO_MISSION_IDS)[number];

export function isStudioMission(missionId: string): missionId is StudioMissionId {
  return (STUDIO_MISSION_IDS as readonly string[]).includes(missionId);
}

export const STUDIO_STEP_IDS = {
  brief: "brief",
  compose: "compose",
  fill: "fill",
  check: "check",
  fix: "fix",
  finalise: "finalise",
} as const;
export const StudioStepIdSchema = z.enum(["brief", "compose", "fill", "check", "fix", "finalise"]);
export type StudioStepId = z.infer<typeof StudioStepIdSchema>;

export const STUDIO_SHIP_STEP_IDS = {
  gate: "gate",
  approve: "approve",
  deliver: "deliver",
} as const;
export const StudioShipStepIdSchema = z.enum(["gate", "approve", "deliver"]);
export type StudioShipStepId = z.infer<typeof StudioShipStepIdSchema>;

export const STUDIO_PUBLIC_STEP_IDS = {
  scan: "scan",
  approve: "approve",
  publish: "publish",
} as const;
export const StudioPublicStepIdSchema = z.enum(["scan", "approve", "publish"]);
export type StudioPublicStepId = z.infer<typeof StudioPublicStepIdSchema>;

export const STUDIO_ARTIFACT_KINDS = {
  brief: "studio-brief",
  version: "studio-version",
  checks: "studio-checks",
  verdict: "studio-publish-verdict",
  shipResult: "studio-ship-result",
  codeVersion: "studio-code-version",
  deployHandoff: "studio-deploy-handoff",
  publicLink: "studio-public-link",
  embedResult: "studio-embed-result",
} as const;
export type StudioArtifactKind = (typeof STUDIO_ARTIFACT_KINDS)[keyof typeof STUDIO_ARTIFACT_KINDS];

export const STUDIO_EVENT_TYPES = [
  "studio.unit.settled",
  "studio.version.committed",
  "studio.checks.reported",
  "studio.ship.requested",
  "studio.ship.decided",
  "studio.shipped",
  "studio.code.unit.settled",
  "studio.code.version.committed",
  "studio.sandbox.reported",
  "studio.public.scanned",
  "studio.public.published",
  "studio.embed.scanned",
  "studio.embed.activated",
  "studio.embed.revoked",
  "studio.attachments.read",
] as const;
export type StudioEventType = (typeof STUDIO_EVENT_TYPES)[number];

export const STUDIO_PUBLISH_TOOL = "studio.publish" as const;
export const STUDIO_OPEN_PR_TOOL = "github.open_pr" as const;
export const SITE_PUBLISH_CAPABILITY = "site.publish" as const;
export const STUDIO_SHIP_POLICY_ID = "studio-ship-approval" as const;
export const STUDIO_CODE_SHIP_POLICY_ID = "studio-code-ship-approval" as const;
export const STUDIO_PUBLIC_POLICY_ID = "studio-public-approval" as const;
export const STUDIO_PUBLIC_PUBLISH_TOOL = "studio.publish_public" as const;

export const STUDIO_KINDS = ["site", "docs", "dashboard", "app"] as const;
export const StudioKindSchema = z.enum(STUDIO_KINDS);
export type StudioKind = z.infer<typeof StudioKindSchema>;

export const ARCHETYPES = [
  "landing",
  "business",
  "portfolio",
  "docs",
  "dashboard",
  "tracker",
  "directory",
  "intake",
] as const;
export const ArchetypeSchema = z.enum(ARCHETYPES);
export type Archetype = z.infer<typeof ArchetypeSchema>;

export const ARCHETYPE_KIND: Record<Archetype, StudioKind> = {
  landing: "site",
  business: "site",
  portfolio: "site",
  docs: "docs",
  dashboard: "dashboard",
  tracker: "app",
  directory: "app",
  intake: "app",
};

export function studioPlaybookKey(archetype: Archetype): string {
  return `${STUDIO_MISSION_ID}:${archetype}`;
}

export const SlugSchema = z.string().regex(/^[a-z][a-z0-9-]{0,31}$/);
export const Sha256Schema = z.string().regex(/^[0-9a-f]{64}$/);
export const KitVersionSchema = z.string().regex(/^\d{1,4}\.\d{1,4}\.\d{1,4}$/);
