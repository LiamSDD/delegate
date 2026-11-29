import type { Metadata } from "next";
import { headers } from "next/headers";

import { GitHubAppChecklist } from "@/components/github-app-setup";
import { ConnectionsPanel } from "@/components/settings/connections-panel";
import { SettingsFrame } from "@/components/settings/settings-frame";
import { connectionsOverview } from "@/server/connections-api";
import { connectionsDeps } from "@/server/deps";
import { githubAppStatus, isOperatorSetupVisible } from "@/server/github-app-status";
import { currentGuest } from "@/server/page-session";
import { requestOrigin } from "@/server/request-origin";

export const metadata: Metadata = { title: "Connections" };

const GITHUB_OUTCOMES: Record<string, { tone: "ok" | "warn"; text: string }> = {
  installed: { tone: "ok", text: "GitHub installation connected to this workspace." },
  authorized: {
    tone: "ok",
    text: "GitHub authorized. Now install the app on the repositories Delegate may open PRs on.",
  },
  not_configured: { tone: "warn", text: "GitHub is not set up on this deployment." },
  state_rejected: {
    tone: "warn",
    text: "The GitHub response did not match this browser session, so it was ignored. Start again from this page.",
  },
  denied: { tone: "warn", text: "GitHub authorization was cancelled." },
  exchange_failed: { tone: "warn", text: "GitHub did not accept the authorization. Try again." },
  not_your_installation: {
    tone: "warn",
    text: "That installation is not accessible to the GitHub account you authorized with, so it was not connected.",
  },
  missing_installation: { tone: "warn", text: "GitHub did not say which installation to connect." },
  github_unavailable: { tone: "warn", text: "GitHub could not be reached. Try again shortly." },
};

export default async function ConnectionsPage({
  searchParams,
}: PageProps<"/settings/connections">) {
  const guest = await currentGuest();
  const deps = connectionsDeps();
  const overview = await connectionsOverview(
    guest?.app ?? (await deps.api.app()),
    guest?.session ?? null,
    deps,
  );
  const origin = requestOrigin(await headers());
  const github = githubAppStatus(process.env);
  const outcomeKey = (await searchParams).github;
  const outcome = typeof outcomeKey === "string" ? GITHUB_OUTCOMES[outcomeKey] : undefined;
  return (
    <SettingsFrame
      current="/settings/connections"
      title="Connect Delegate to your tools, and your tools to Delegate"
      summary="Call Delegate from Claude Code, Codex or any MCP client; give it your own MCP servers and GitHub repositories. Every call goes through the same policies, approvals and audit log as the web app."
    >
      {outcome === undefined ? null : (
        <p
          role="status"
          className={`rounded-lg border px-3 py-2 text-sm ${
            outcome.tone === "ok"
              ? "border-success/30 bg-success-soft text-success"
              : "border-warning/30 bg-warning-soft text-warning"
          }`}
        >
          {outcome.text}
        </p>
      )}
      <ConnectionsPanel
        initial={overview}
        origin={origin}
        githubSetup={
          isOperatorSetupVisible(process.env) && !github.complete ? (
            <GitHubAppChecklist status={github} origin={origin} />
          ) : null
        }
      />
    </SettingsFrame>
  );
}
