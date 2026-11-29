import { ChevronRight, Plus } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";

import { EmptyState, PageHeader, PageShell } from "@/components/ui/page";
import { missionLabel } from "@/lib/m2-contract";
import { RETENTION_NOTE } from "@/lib/retention";
import { formatDuration } from "@/lib/runs/run-view";
import { relativeTime } from "@/lib/studio/labels";
import { apiDeps } from "@/server/deps";
import { reviveOrSweep } from "@/server/durable";
import { currentGuest } from "@/server/page-session";
import { getRunRecord, listOpenRuns, listRuns, type RunListItem } from "@/server/runs";
import { NEW_RUN_HREF } from "@/lib/runs/new-run";

export const maxDuration = 300;

export const metadata: Metadata = { title: "Runs" };

const STATUS: Record<RunListItem["status"], { label: string; className: string }> = {
  planning: { label: "Planning", className: "badge-accent" },
  awaiting_plan_approval: { label: "Plan ready", className: "badge-accent" },
  running: { label: "Running", className: "badge-accent" },
  awaiting_approval: { label: "Needs approval", className: "badge-warning" },
  completed: { label: "Completed", className: "badge-success" },
  failed: { label: "Failed", className: "badge-danger" },
};

function duration(run: RunListItem): string {
  if (run.finishedAt === null) return "in progress";
  return formatDuration(run.finishedAt.getTime() - run.createdAt.getTime());
}

const dateFormat = new Intl.DateTimeFormat("en-GB", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "UTC",
});

function created(date: Date, now: number): string {
  const relative = relativeTime(date.toISOString(), now);
  return relative === "" ? dateFormat.format(date) : relative;
}

export default async function RunsPage() {
  const guest = await currentGuest();
  if (guest !== null) {
    const deps = apiDeps();
    for (const id of await listOpenRuns(guest.app, guest.session)) {
      const record = await getRunRecord(guest.app, guest.session.userId, id);
      if (record !== null) await reviveOrSweep(guest.app, guest.session.userId, record, deps);
    }
  }
  const runs = guest === null ? [] : await listRuns(guest.app, guest.session);
  const now = new Date().getTime();

  const inProgress = runs.filter((run) => run.finishedAt === null).length;

  return (
    <PageShell>
      <PageHeader
        title="Your recent runs"
        description={
          <>Runs started from this browser. Each one replays from its event log. {RETENTION_NOTE}</>
        }
        actions={
          <Link href={NEW_RUN_HREF} className="btn btn-primary">
            <Plus aria-hidden="true" />
            New run
          </Link>
        }
        meta={
          runs.length === 0 ? undefined : (
            <span className="tabular">
              {runs.length} run{runs.length === 1 ? "" : "s"}
              {inProgress === 0 ? "" : ` · ${String(inProgress)} in progress`}
            </span>
          )
        }
      />

      {runs.length === 0 ? (
        <EmptyState
          title="No runs yet"
          description="Paste a company URL, a GitHub repository or a goal on the home page to start a run."
          action={
            <Link href={NEW_RUN_HREF} className="btn btn-secondary btn-sm">
              Start a run
            </Link>
          }
        />
      ) : (
        <div className="@container">
          <ul
            aria-label="Recent runs, newest first"
            className="card stagger divide-y divide-border overflow-hidden @2xl:hidden"
          >
            {runs.map((run) => {
              const status = STATUS[run.status];
              return (
                <li key={run.id}>
                  <Link
                    href={`/runs/${run.id}`}
                    className="flex items-center gap-3 px-4 py-3.5 transition-colors hover:bg-surface-2/60"
                  >
                    <span className="flex min-w-0 flex-1 flex-col gap-1">
                      <span className="flex min-w-0 items-center gap-2">
                        <span className="title-card truncate">
                          {run.target ?? run.id.slice(0, 8)}
                        </span>
                        {run.execution === "simulated" ? (
                          <span className="badge badge-warning">Simulated</span>
                        ) : null}
                      </span>
                      <span className="flex flex-wrap items-center gap-x-1.5 text-xs text-text-subtle tabular">
                        <span>{missionLabel(run.mission)}</span>
                        <span aria-hidden="true">·</span>
                        <span>{duration(run)}</span>
                        <span aria-hidden="true">·</span>
                        <time
                          dateTime={run.createdAt.toISOString()}
                          title={`${dateFormat.format(run.createdAt)} UTC`}
                        >
                          {created(run.createdAt, now)}
                        </time>
                      </span>
                    </span>
                    <span className={`badge shrink-0 ${status.className}`}>{status.label}</span>
                    <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-text-subtle" />
                  </Link>
                </li>
              );
            })}
          </ul>

          <div className="table-wrap hidden @2xl:block">
            <table className="table-ui">
              <caption className="sr-only">Recent runs, newest first</caption>
              <thead>
                <tr>
                  <th scope="col" className="w-[38%]">
                    Target
                  </th>
                  <th scope="col">Mission</th>
                  <th scope="col">Status</th>
                  <th scope="col">Duration</th>
                  <th scope="col" className="text-right">
                    Created
                  </th>
                </tr>
              </thead>
              <tbody>
                {runs.map((run) => {
                  const status = STATUS[run.status];
                  return (
                    <tr key={run.id}>
                      <td className="max-w-0 align-middle">
                        <span className="flex min-w-0 items-center gap-2">
                          <Link
                            href={`/runs/${run.id}`}
                            className="title-card truncate transition-colors hover:text-accent"
                          >
                            {run.target ?? run.id.slice(0, 8)}
                          </Link>
                          {run.execution === "simulated" ? (
                            <span className="badge badge-warning">Simulated</span>
                          ) : null}
                        </span>
                      </td>
                      <td className="align-middle text-text-muted">{missionLabel(run.mission)}</td>
                      <td className="align-middle">
                        <span className={`badge ${status.className}`}>{status.label}</span>
                      </td>
                      <td className="align-middle text-text-muted tabular">{duration(run)}</td>
                      <td className="text-right align-middle text-text-muted tabular">
                        <time
                          dateTime={run.createdAt.toISOString()}
                          title={`${dateFormat.format(run.createdAt)} UTC`}
                        >
                          {created(run.createdAt, now)}
                        </time>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </PageShell>
  );
}
