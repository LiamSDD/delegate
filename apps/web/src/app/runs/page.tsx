import type { Metadata } from "next";
import Link from "next/link";

import { missionLabel } from "@/lib/m2-contract";
import { RETENTION_NOTE } from "@/lib/retention";
import { formatDuration } from "@/lib/runs/run-view";
import { relativeTime } from "@/lib/studio/labels";
import { apiDeps } from "@/server/deps";
import { reviveOrSweep } from "@/server/durable";
import { currentGuest } from "@/server/page-session";
import { getRunRecord, listOpenRuns, listRuns, type RunListItem } from "@/server/runs";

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

  return (
    <div className="page flex flex-col gap-6 py-8 sm:py-10">
      <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div className="flex flex-col gap-2">
          <h1 className="font-serif text-display-sm tracking-display text-balance">
            Your recent runs
          </h1>
          <p className="max-w-xl text-sm text-pretty text-text-muted">
            Runs started from this browser. Each one replays from its event log. {RETENTION_NOTE}
          </p>
        </div>
        <Link href="/?focus=mission" className="btn btn-primary self-start sm:self-auto">
          New run
        </Link>
      </header>

      {runs.length === 0 ? (
        <div className="card flex flex-col items-start gap-3 p-6">
          <h2 className="text-sm font-medium text-text">No runs yet</h2>
          <p className="max-w-lg text-sm text-text-muted">
            Paste a company URL, a GitHub repository or a goal on the home page to start a run.
          </p>
          <Link href="/?focus=mission" className="btn btn-secondary btn-sm">
            Start a run
          </Link>
        </div>
      ) : (
        <div className="card overflow-x-auto">
          <table className="table-ui min-w-[40rem]">
            <caption className="sr-only">Recent runs, newest first</caption>
            <thead>
              <tr>
                <th scope="col" className="px-4">
                  Target
                </th>
                <th scope="col" className="px-4">
                  Mission
                </th>
                <th scope="col" className="px-4">
                  Status
                </th>
                <th scope="col" className="px-4">
                  Duration
                </th>
                <th scope="col" className="px-4">
                  Created
                </th>
              </tr>
            </thead>
            <tbody>
              {runs.map((run) => {
                const status = STATUS[run.status];
                return (
                  <tr key={run.id}>
                    <td className="max-w-80 px-4 py-3 align-middle">
                      <span className="flex min-w-0 items-center gap-2">
                        <Link
                          href={`/runs/${run.id}`}
                          className="truncate font-medium text-text transition-colors hover:text-accent"
                        >
                          {run.target ?? run.id.slice(0, 8)}
                        </Link>
                        {run.execution === "simulated" ? (
                          <span className="badge badge-warning">Simulated</span>
                        ) : null}
                      </span>
                    </td>
                    <td className="px-4 py-3 align-middle text-text-muted">
                      {missionLabel(run.mission)}
                    </td>
                    <td className="px-4 py-3 align-middle">
                      <span className={`badge ${status.className}`}>{status.label}</span>
                    </td>
                    <td className="px-4 py-3 align-middle text-text-muted tabular">
                      {duration(run)}
                    </td>
                    <td className="px-4 py-3 align-middle text-text-muted tabular">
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
      )}
    </div>
  );
}
