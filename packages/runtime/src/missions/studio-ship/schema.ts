import {
  CheckSummarySchema,
  KitVersionSchema,
  PublishVerdictSchema,
  Sha256Schema,
  STUDIO_COPY,
  STUDIO_QUOTAS,
  STUDIO_RETENTION,
  ShipTargetSchema,
} from "@delegate/studio";
import { z } from "zod";

export const STUDIO_SHIP_SYSTEM_ACTOR_ID = "studio-ship";

export const SHIP_FILE_PATH_PATTERN =
  /^(?!\/)(?!.*(?:^|\/)\.{1,2}(?:\/|$))[A-Za-z0-9][A-Za-z0-9._/-]{0,119}$/;

export const ShipPinnedFileSchema = z.strictObject({
  path: z.string().regex(SHIP_FILE_PATH_PATTERN),
  sha256: Sha256Schema,
  bytes: z.number().int().nonnegative(),
});
export type ShipPinnedFile = z.infer<typeof ShipPinnedFileSchema>;

export const StudioShipVerdictArtifactSchema = z.strictObject({
  target: ShipTargetSchema,
  projectId: z.uuid(),
  versionId: z.uuid(),
  versionNumber: z.number().int().nonnegative(),
  specHash: Sha256Schema,
  outputHash: Sha256Schema,
  exportHash: Sha256Schema.nullable(),
  kitVersion: KitVersionSchema,
  versionKitVersion: KitVersionSchema,
  kitUpdated: z.boolean(),
  checks: z.strictObject({ gate: z.enum(["pass", "fail"]), summary: CheckSummarySchema }),
  verdict: PublishVerdictSchema,
  integrity: z.string().max(400).nullable(),
  files: z.array(ShipPinnedFileSchema).min(1).max(64),
  bytes: z.number().int().nonnegative(),
});
export type StudioShipVerdictArtifact = z.infer<typeof StudioShipVerdictArtifactSchema>;

export function studioShipApprovalId(outputHash: string, specHash: string): string {
  return `ship_${specHash.slice(0, 12)}${outputHash.slice(0, 12)}`;
}

const day = STUDIO_RETENTION.publication;

export const STUDIO_SHIP_FAILURES = {
  notFound: {
    code: "ship_version_not_found",
    message: "This version is no longer available in this workspace, so nothing was shipped.",
  },
  scaffold: {
    code: "ship_scaffold",
    message:
      "The scaffold is a placeholder assembled from your own words. Wait for version 1, or make a change, and ship that version.",
  },
  datasets: {
    code: "ship_datasets_missing",
    message:
      "A dataset this site uses is no longer stored, so the site cannot be rebuilt. Upload the CSV again and try once more.",
  },
  compile: {
    code: "ship_compile_failed",
    message:
      "This version could not be rebuilt with the current kit, so nothing was shipped. Make a small change to create a new version and try again.",
  },
  integrity: {
    code: "ship_integrity",
    message:
      "The rebuilt files do not match the version you approved, so nothing was shipped. Start again from the latest version.",
  },
  noReviewer: {
    code: "ship_no_reviewer",
    message:
      "Shipping needs your approval in the Studio workbench, and this run cannot ask for it, so nothing was shipped.",
  },
  notHuman: {
    code: "ship_approval_not_human",
    message: "Only a person can approve shipping, so nothing was shipped.",
  },
  otherVersion: {
    code: "ship_approval_other_version",
    message:
      "The approval named a different version from the one shown, so nothing was shipped. Approve the version on screen.",
  },
  workspaceQuota: {
    code: "ship_workspace_limit",
    message: `This workspace has shipped as often as one day allows (${String(STUDIO_QUOTAS["publish.workspace.day"].limit)} a day). Live links stay up; try again tomorrow, or download the project.`,
  },
  githubUserQuota: {
    code: "ship_github_user_limit",
    message: `Your GitHub account has shipped as often as one day allows (${String(STUDIO_QUOTAS["publish.github-user.day"].limit)} a day, across workspaces). Try again tomorrow, or download the project.`,
  },
  identityDenied: {
    code: "ship_identity_denied",
    message:
      "This GitHub account cannot publish share links: an earlier page was taken down by Delegate's operator. Download and Open in StackBlitz still work.",
  },
  suspended: {
    code: "ship_publish_not_authorised",
    message:
      "The database refused this share link, so nothing was published. Either a link of this project was taken down (only Delegate's operator can restore it), or it found no approval of these exact bytes in this run.",
  },
  liveLimit: {
    code: "ship_live_limit",
    message: `A workspace and a GitHub account can each have ${String(day.livePerWorkspace)} live share links, and ${String(day.perDay)} new links a day. Revoke one in the Ship tab, or wait for one to expire.`,
  },
  publishRefused: {
    code: "ship_publish_refused",
    message:
      "The database refused this share link for these exact bytes, so nothing was published. Start again from the latest version.",
  },
  noGithubApp: {
    code: "ship_no_github_app",
    message:
      "No GitHub App is configured on this deployment, so pull requests cannot be opened. Download the project instead.",
  },
  notInstalled: {
    code: "ship_not_installed",
    message:
      "The Delegate GitHub App connected to this workspace does not cover that repository. Install it on the repository, or pick another one.",
  },
  noCollaborator: {
    code: "ship_no_collaborator",
    message:
      "The GitHub connection does not record which account connected it, so push access cannot be checked. Reconnect GitHub and try again.",
  },
  noPushAccess: {
    code: "ship_no_push_access",
    message:
      "Your GitHub account cannot push to that repository, so no pull request was opened. Pick a repository you can write to.",
  },
  github: {
    code: "ship_github_failed",
    message:
      "GitHub did not accept the pull request, so nothing was pushed. Try again in a minute; the approval is kept for this run only.",
  },
  path: {
    code: "ship_path_refused",
    message:
      "A file would land outside the chosen directory or under .github, so nothing was pushed.",
  },
} as const;

export const STUDIO_SHIP_COPY = {
  pullRequestNeedsGithub:
    "Pull requests need a connected GitHub account and a repository the Delegate GitHub App covers. Download and Open in StackBlitz work for everyone.",
  rejected: "Not shipped: you decided not to ship this version.",
  timedOut: "Not shipped: nobody approved it within 10 minutes. Start again when you are ready.",
  blocked:
    "Not shipped: the publish gate found something a share link or pull request must not carry. The findings are listed with the verdict.",
  builtWith: "Built with Delegate Studio",
} as const;

export const STUDIO_SHIP_CONSENT = STUDIO_COPY.shareIsConsent;
