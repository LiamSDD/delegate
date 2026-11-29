import { ChevronRight } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";

import { Section, Stat } from "@/components/ui/page";
import type { WorkspaceOverview } from "@/server/control/workspace";

import { SettingsBody, SettingsEmpty, settingsList } from "./section";
import { SettingsFrame, SettingsSection, visibleSettingsPages } from "./settings-frame";
import { ThemeChoice } from "./theme-choice";
import { NEW_RUN_HREF } from "@/lib/runs/new-run";

export const OVERVIEW_TITLE = "Your workspace, its rules and its data";
export const OVERVIEW_SUMMARY =
  "What this browser's workspace is, how long Delegate keeps what it produces, and where to change how it connects, what it may do and what happens to its data.";

const createdFormat = new Intl.DateTimeFormat("en-GB", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "UTC",
});

const dayFormat = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeZone: "UTC" });

const timeFormat = new Intl.DateTimeFormat("en-GB", { timeStyle: "short", timeZone: "UTC" });

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid min-w-0 grid-cols-1 gap-1 px-4 py-3 @lg:grid-cols-[9rem_minmax(0,1fr)] @lg:gap-4 @lg:px-5">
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

function linked(workspace: WorkspaceOverview): number {
  return workspace.connectors + workspace.githubInstallations;
}

function WorkspaceStats({ workspace }: { workspace: WorkspaceOverview }) {
  const keeps = workspace.demo && workspace.retentionDays !== null;
  return (
    <div className="stagger grid grid-cols-2 gap-3 @2xl:grid-cols-4">
      <Stat
        label="Kind"
        value={workspace.tier === "connected" ? "Connected" : "This browser"}
        hint={workspace.tier === "connected" ? "Linked to your tools" : "Identified by a cookie"}
      />
      <Stat
        label="Created"
        value={dayFormat.format(workspace.createdAt)}
        hint={`${timeFormat.format(workspace.createdAt)} UTC`}
      />
      <Stat
        label="Retention"
        value={
          keeps
            ? `${String(workspace.retentionDays)} ${workspace.retentionDays === 1 ? "day" : "days"}`
            : "Until deleted"
        }
        hint={keeps ? "Then runs are removed" : "No automatic deletion"}
      />
      <Stat
        label="Linked tools"
        value={String(linked(workspace))}
        hint={`${String(workspace.connectors)} MCP · ${String(workspace.githubInstallations)} GitHub`}
      />
    </div>
  );
}

function WorkspaceFacts({ workspace }: { workspace: WorkspaceOverview | null }) {
  if (workspace === null)
    return (
      <SettingsBody>
        <SettingsEmpty
          title="No workspace yet"
          action={
            <Link href={NEW_RUN_HREF} className="btn btn-secondary btn-sm">
              Start a run
            </Link>
          }
        >
          Delegate creates a workspace with your first run, kept in this browser by a cookie. No
          account is needed. Its id, kind, creation date and retention period will be listed here.
        </SettingsEmpty>
      </SettingsBody>
    );
  const connected = workspace.tier === "connected";
  const renamable = visibleSettingsPages().some((page) => page.href === "/settings/workspace");
  return (
    <dl className={settingsList}>
      <Row label="Name">
        <span className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-1">
          <span className="min-w-0 font-medium break-words">{workspace.name}</span>
          {renamable ? (
            <Link href="/settings/workspace" className="link text-xs">
              Rename
            </Link>
          ) : null}
        </span>
      </Row>
      <Row label="Workspace id">
        <span className="font-mono text-xs break-all">{workspace.id}</span>
      </Row>
      <Row label="Kind">
        <span className="flex min-w-0 flex-col items-start gap-1.5">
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
      {workspace === null ? null : <WorkspaceStats workspace={workspace} />}

      <SettingsSection
        id="workspace"
        title="Workspace"
        lede="What this browser's workspace is, and how long Delegate keeps what it produces."
      >
        <WorkspaceFacts workspace={workspace} />
      </SettingsSection>

      <Section id="sections" title="Settings pages" className="pt-2">
        <ul className="stagger grid grid-cols-1 gap-3 @xl:grid-cols-2">
          {visibleSettingsPages()
            .filter((page) => page.href !== "/settings")
            .map((page) => (
              <li key={page.href} className="flex min-w-0">
                <Link
                  href={page.href}
                  className="card card-interactive group flex min-w-0 flex-1 items-start justify-between gap-3 p-4"
                >
                  <span className="flex min-w-0 flex-col gap-1">
                    <span className="title-card">{page.label}</span>
                    <span className="text-sm text-text-muted text-pretty">{page.summary}</span>
                  </span>
                  <ChevronRight
                    className="mt-0.5 size-4 shrink-0 text-text-subtle transition-[color,transform] group-hover:translate-x-0.5 group-hover:text-text"
                    aria-hidden="true"
                  />
                </Link>
              </li>
            ))}
        </ul>
      </Section>

      <SettingsSection
        id="theme"
        title="Theme"
        lede="Stored in this browser only. It is not part of your workspace data."
        actions={<ThemeChoice />}
      />

      {deployment === undefined ? null : (
        <div className="@container card flex min-w-0 flex-col p-4 @lg:p-5">{deployment}</div>
      )}
    </SettingsFrame>
  );
}
