import { ChevronRight } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";

import type { WorkspaceOverview } from "@/server/control/workspace";

import { SettingsFrame, SettingsSection, visibleSettingsPages } from "./settings-frame";
import { ThemeChoice } from "./theme-choice";

export const OVERVIEW_TITLE = "Your workspace, its rules and its data";
export const OVERVIEW_SUMMARY =
  "What this browser's workspace is, how long Delegate keeps what it produces, and where to change how it connects, what it may do and what happens to its data.";

const createdFormat = new Intl.DateTimeFormat("en-GB", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "UTC",
});

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-1 gap-1 border-b border-border px-4 py-3 last:border-b-0 sm:grid-cols-[10rem_minmax(0,1fr)] sm:gap-4">
      <dt className="text-sm text-text-muted">{label}</dt>
      <dd className="min-w-0 text-sm text-text">{children}</dd>
    </div>
  );
}

function retention(workspace: WorkspaceOverview): string {
  if (workspace.retentionDays === null)
    return "No automatic deletion: runs are kept until you delete them.";
  const days = `${String(workspace.retentionDays)} ${workspace.retentionDays === 1 ? "day" : "days"}`;
  if (!workspace.demo)
    return `${days} is recorded, but this workspace is not kept in a browser, so runs are kept until you delete them.`;
  return `${days}. A run, with its events, artifacts and audit entries, is removed once it is older than ${days}.`;
}

function WorkspaceFacts({ workspace }: { workspace: WorkspaceOverview | null }) {
  if (workspace === null)
    return (
      <div data-empty-state="" className="card flex flex-col items-start gap-3 p-4">
        <div className="flex max-w-2xl flex-col gap-1">
          <p className="text-sm font-medium text-text">No workspace yet</p>
          <p className="text-sm text-text-muted text-pretty">
            Delegate creates a workspace with your first run, kept in this browser by a cookie. No
            account is needed. Its id, kind, creation date and retention period will be listed here.
          </p>
        </div>
        <Link href="/?focus=mission" className="btn btn-secondary btn-sm">
          Start a run
        </Link>
      </div>
    );
  const connected = workspace.tier === "connected";
  return (
    <dl className="card flex flex-col">
      <Row label="Workspace id">
        <span className="font-mono text-xs break-all">{workspace.id}</span>
      </Row>
      <Row label="Kind">
        <span className="flex flex-col items-start gap-1.5">
          <span className={connected ? "badge badge-accent" : "badge"}>
            {connected ? "Connected" : "This browser"}
          </span>
          <span className="text-text-muted text-pretty">
            {connected
              ? `Anonymous, with ${String(workspace.connectors)} MCP ${workspace.connectors === 1 ? "connector" : "connectors"} and ${String(workspace.githubInstallations)} GitHub ${workspace.githubInstallations === 1 ? "installation" : "installations"} linked.`
              : "Anonymous, identified by a cookie in this browser. Nothing is linked yet; it becomes connected when you add an MCP server or GitHub."}
          </span>
        </span>
      </Row>
      <Row label="Created">
        <time dateTime={workspace.createdAt.toISOString()} className="tabular">
          {createdFormat.format(workspace.createdAt)} UTC
        </time>
      </Row>
      <Row label="Retention">
        <span className="text-pretty">{retention(workspace)}</span>
      </Row>
      <Row label="Your role">{workspace.role ?? "none"}</Row>
    </dl>
  );
}

export function SettingsOverview({
  workspace,
  deployment,
}: {
  workspace: WorkspaceOverview | null;
  deployment?: ReactNode;
}) {
  return (
    <SettingsFrame current="/settings" title={OVERVIEW_TITLE} summary={OVERVIEW_SUMMARY}>
      <SettingsSection id="workspace" title="Workspace">
        <WorkspaceFacts workspace={workspace} />
      </SettingsSection>

      <SettingsSection id="sections" title="Settings pages">
        <ul className="card flex flex-col overflow-hidden">
          {visibleSettingsPages()
            .filter((page) => page.href !== "/settings")
            .map((page) => (
              <li key={page.href} className="border-b border-border last:border-b-0">
                <Link
                  href={page.href}
                  className="group flex items-center justify-between gap-4 px-4 py-3 transition-colors hover:bg-surface-2"
                >
                  <span className="flex min-w-0 flex-col gap-0.5">
                    <span className="text-sm font-medium text-text">{page.label}</span>
                    <span className="text-sm text-text-muted text-pretty">{page.summary}</span>
                  </span>
                  <ChevronRight
                    className="size-4 shrink-0 text-text-subtle group-hover:text-text"
                    aria-hidden="true"
                  />
                </Link>
              </li>
            ))}
        </ul>
      </SettingsSection>

      <SettingsSection id="theme" title="Theme">
        <ThemeChoice />
      </SettingsSection>

      {deployment === undefined ? null : (
        <div className="flex min-w-0 flex-col border-t border-border pt-6">{deployment}</div>
      )}
    </SettingsFrame>
  );
}
