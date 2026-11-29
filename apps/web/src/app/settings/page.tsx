import type { Metadata } from "next";
import { headers } from "next/headers";

import { GitHubAppChecklist } from "@/components/github-app-setup";
import { SettingsOverview } from "@/components/settings/overview";
import { workspaceOverview } from "@/server/control/workspace";
import { githubAppStatus, isOperatorSetupVisible } from "@/server/github-app-status";
import { currentGuest } from "@/server/page-session";
import { requestOrigin } from "@/server/request-origin";

export const metadata: Metadata = { title: "Settings" };

export const dynamic = "force-dynamic";

export default async function SettingsPage() {
  const github = githubAppStatus(process.env);
  const guest = await currentGuest();
  const workspace = guest === null ? null : await workspaceOverview(guest.app, guest.session);
  const deployment =
    isOperatorSetupVisible(process.env) && !github.complete ? (
      <GitHubAppChecklist status={github} origin={requestOrigin(await headers())} />
    ) : undefined;
  return <SettingsOverview workspace={workspace} deployment={deployment} />;
}
