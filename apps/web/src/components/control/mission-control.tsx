import Link from "next/link";
import type { ReactNode } from "react";

import { PageHeader, PageShell, Stat } from "@/components/ui/page";
import { ACTIVE_RUNS_LIMIT } from "@/server/control/active-runs";
import { INBOX_LIMIT } from "@/server/control/inbox";
import { CONTROL_REFRESH_MS, type MissionControl } from "@/server/control/overview";
import { STALE_AFTER_MS } from "@/server/runs";

import { ActiveRunsList } from "./active-runs";
import { ApprovalsInbox } from "./approvals-inbox";
import { AutoRefresh, RefreshButton, RefreshStatus } from "./auto-refresh";
import { formatCount, plural, utcDateTime } from "./format";
import { AuditLink, RecentDecisions } from "./recent-decisions";
import { SafetySwitches } from "./safety-switches";
import { ControlSection, SkeletonCard } from "./section";
import { UsagePanel } from "./usage-panel";
import { NEW_RUN_HREF } from "@/lib/runs/new-run";

export const CONTROL_TITLE = "Everything running, and what is waiting on you";
export const CONTROL_SUMMARY =
  "Active runs, every approval waiting across them, what the workspace has used, and two switches to hold or stop work. Read from the run log, for this workspace only.";

export const CONTROL_SECTIONS = [
  { id: "approvals", label: "Approvals inbox", title: "Waiting for a decision" },
  { id: "active-runs", label: "Active runs", title: "Running now" },
  { id: "safety", label: "Safety switches", title: "Hold or stop work" },
  { id: "usage", label: "Usage and limits", title: "What this workspace has used" },
  { id: "decisions", label: "Policy decisions", title: "Recent policy decisions" },
] as const;

const COLUMNS =
  "grid grid-cols-1 items-start gap-8 @5xl:grid-cols-[minmax(0,1fr)_22rem] @5xl:gap-x-6 @7xl:grid-cols-[minmax(0,1fr)_25rem]";
const SIDE = "flex min-w-0 flex-col gap-8 @5xl:sticky @5xl:top-[calc(var(--shell-top)+1.5rem)]";
const STATS = "grid grid-cols-1 gap-3 @xs:grid-cols-2 @3xl:grid-cols-4";

export function ControlFrame({
  meta,
  actions,
  busy = false,
  children,
}: {
  meta: ReactNode;
  actions: ReactNode;
  busy?: boolean;
  children: ReactNode;
}) {
  return (
    <div aria-busy={busy ? "true" : undefined} className="min-w-0">
      <PageShell width="wide">
        <PageHeader
          eyebrow="Mission Control"
          title={CONTROL_TITLE}
          description={CONTROL_SUMMARY}
          actions={actions}
          meta={meta}
        />
        <div className="@container flex min-w-0 flex-col gap-8">{children}</div>
      </PageShell>
    </div>
  );
}

function activeCount(control: MissionControl): number {
  return control.active.runs.reduce(
    (sum, run) =>
      sum +
      1 +
      run.children.filter((child) => child.status !== "completed" && child.status !== "failed")
        .length,
    0,
  );
}

function stalledCount(control: MissionControl): number {
  return control.active.runs.reduce(
    (sum, run) =>
      sum + (run.stalled ? 1 : 0) + run.children.filter((child) => child.stalled).length,
    0,
  );
}

function inboxMix(control: MissionControl): string {
  const items = control.inbox.items;
  if (items.length === 0) return "Nothing needs you";
  const plans = items.filter((item) => item.kind === "plan").length;
  const tools = items.filter((item) => item.kind === "tool").length;
  const ships = items.filter((item) => item.kind === "ship").length;
  return [
    plans === 0 ? null : plural(plans, "plan"),
    tools === 0 ? null : plural(tools, "tool call"),
    ships === 0 ? null : plural(ships, "ship"),
  ]
    .filter((part) => part !== null)
    .join(" · ");
}

function ControlStats({ control, active }: { control: MissionControl; active: number }) {
  const { usage } = control;
  const stalled = stalledCount(control);
  const tokens = usage.missions.reduce((sum, row) => sum + row.inputTokens + row.outputTokens, 0);
  return (
    <div className={STATS}>
      <Stat
        label="Approvals waiting"
        value={formatCount(control.inbox.items.length)}
        hint={inboxMix(control)}
      />
      <Stat
        label="Active runs"
        value={formatCount(active)}
        hint={
          control.runsPausedAt !== null
            ? "New runs paused"
            : stalled === 0
              ? "None stalled"
              : `${formatCount(stalled)} stalled`
        }
      />
      <Stat
        label="Runs started, last hour"
        value={formatCount(usage.quota.lastHour)}
        hint={`${formatCount(usage.quota.today)} today (UTC)`}
      />
      <Stat
        label={`Tokens, last ${String(usage.windowDays)} days`}
        value={formatCount(tokens)}
        hint={plural(usage.fallbacks.total, "model fallback")}
      />
    </div>
  );
}

export function MissionControlView({ control }: { control: MissionControl }) {
  const renderedAt = control.renderedAt.getTime();
  const active = activeCount(control);
  const [approvals, runs, safety, usage, decisions] = CONTROL_SECTIONS;
  return (
    <ControlFrame
      meta={
        <RefreshStatus
          renderedAt={control.renderedAt.toISOString()}
          intervalMs={CONTROL_REFRESH_MS}
        />
      }
      actions={<AutoRefresh intervalMs={CONTROL_REFRESH_MS} />}
    >
      {control.hasWorkspace ? null : (
        <div
          role="status"
          className="card flex flex-col items-start gap-3 p-4 @xl:flex-row @xl:items-center @xl:justify-between"
        >
          <p className="min-w-0 text-sm text-text-muted">
            This browser has no workspace yet, so every section below is empty. A workspace is
            created with your first run.
          </p>
          <Link href={NEW_RUN_HREF} className="btn btn-primary btn-sm">
            Start a run
          </Link>
        </div>
      )}
      {control.runsPausedAt === null ? null : (
        <p
          role="status"
          data-paused-banner=""
          className="rounded-lg border border-warning/30 bg-warning-soft px-3 py-2 text-sm text-warning"
        >
          New runs are paused for this workspace since {utcDateTime.format(control.runsPausedAt)}{" "}
          UTC. Nothing new starts until you resume them under{" "}
          <a href={`#${safety.id}`} className="underline underline-offset-4">
            Safety switches
          </a>
          .
        </p>
      )}

      <ControlStats control={control} active={active} />

      <div className={COLUMNS}>
        <div className="flex min-w-0 flex-col gap-8">
          <ControlSection
            id={approvals.id}
            label={approvals.label}
            title={approvals.title}
            aside={
              <span className="badge tabular">
                {plural(control.inbox.items.length, "request")} pending
              </span>
            }
          >
            <ApprovalsInbox
              items={control.inbox.items}
              truncated={control.inbox.truncated}
              limit={INBOX_LIMIT}
              renderedAt={renderedAt}
            />
          </ControlSection>

          <ControlSection
            id={runs.id}
            label={runs.label}
            title={runs.title}
            aside={<span className="badge tabular">{plural(active, "run")} active</span>}
          >
            <ActiveRunsList
              active={control.active}
              renderedAt={renderedAt}
              staleAfterMs={STALE_AFTER_MS}
              limit={ACTIVE_RUNS_LIMIT}
            />
          </ControlSection>
        </div>

        <div className={SIDE}>
          <ControlSection id={safety.id} label={safety.label} title={safety.title}>
            <SafetySwitches
              pausedAt={control.runsPausedAt?.toISOString() ?? null}
              activeRuns={active}
              hasWorkspace={control.hasWorkspace}
              activity={control.switchActivity.map((entry) => ({
                id: entry.id,
                action: entry.action,
                at: entry.at.toISOString(),
                runs: entry.runs,
              }))}
            />
          </ControlSection>
        </div>
      </div>

      <div className={COLUMNS}>
        <div className="flex min-w-0 flex-col gap-8">
          <ControlSection id={usage.id} label={usage.label} title={usage.title}>
            <UsagePanel usage={control.usage} />
          </ControlSection>
        </div>
        <div className="flex min-w-0 flex-col gap-8">
          <ControlSection
            id={decisions.id}
            label={decisions.label}
            title={decisions.title}
            aside={<AuditLink />}
          >
            <RecentDecisions decisions={control.decisions} />
          </ControlSection>
        </div>
      </div>
    </ControlFrame>
  );
}

function StatSkeleton({ label }: { label: string }) {
  return (
    <Stat
      label={label}
      value={<span aria-hidden="true" className="skeleton mt-1 block h-6 w-14" />}
      hint={<span aria-hidden="true" className="skeleton mt-1 block h-3 w-24" />}
    />
  );
}

export function MissionControlLoading() {
  const [approvals, runs, safety, usage, decisions] = CONTROL_SECTIONS;
  return (
    <ControlFrame
      busy
      meta={<p role="status">Reading the run log…</p>}
      actions={<RefreshButton disabled />}
    >
      <div className={STATS}>
        <StatSkeleton label="Approvals waiting" />
        <StatSkeleton label="Active runs" />
        <StatSkeleton label="Runs started, last hour" />
        <StatSkeleton label="Tokens, last 7 days" />
      </div>
      <div className={COLUMNS}>
        <div className="flex min-w-0 flex-col gap-8">
          <ControlSection id={approvals.id} label={approvals.label} title={approvals.title}>
            <SkeletonCard rows={2} />
          </ControlSection>
          <ControlSection id={runs.id} label={runs.label} title={runs.title}>
            <SkeletonCard rows={2} />
          </ControlSection>
        </div>
        <div className="flex min-w-0 flex-col gap-8">
          <ControlSection id={safety.id} label={safety.label} title={safety.title}>
            <SkeletonCard rows={2} />
          </ControlSection>
        </div>
      </div>
      <div className={COLUMNS}>
        <div className="flex min-w-0 flex-col gap-8">
          <ControlSection id={usage.id} label={usage.label} title={usage.title}>
            <div aria-hidden="true" className="grid grid-cols-1 gap-3 @xl:grid-cols-2">
              {[0, 1, 2, 3].map((tile) => (
                <div key={tile} className="card flex flex-col gap-3 p-4">
                  <span className="skeleton h-4 w-28" />
                  <span className="skeleton h-6 w-20" />
                  <span className="skeleton h-3.5 w-3/4" />
                </div>
              ))}
            </div>
          </ControlSection>
        </div>
        <div className="flex min-w-0 flex-col gap-8">
          <ControlSection id={decisions.id} label={decisions.label} title={decisions.title}>
            <SkeletonCard rows={3} />
          </ControlSection>
        </div>
      </div>
    </ControlFrame>
  );
}
