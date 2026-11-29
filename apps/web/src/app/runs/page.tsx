import { ChevronRight, Plus } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { after } from "next/server";
import { Suspense } from "react";

import { RunsFilters, RunsLiveRefresh } from "@/components/run/runs-filters";
import { EmptyState, PageHeader, PageShell } from "@/components/ui/page";
import { missionLabel } from "@/lib/m2-contract";
import { RETENTION_NOTE } from "@/lib/retention";
import { formatDuration } from "@/lib/runs/run-view";
import { BADGE_CLASS, runStatusLabel } from "@/lib/runs/status-label";
import { relativeTime } from "@/lib/studio/labels";
import { apiDeps } from "@/server/deps";
import { reviveOrSweep } from "@/server/durable";
import { currentGuest } from "@/server/page-session";
import { getRunRecord, listOpenRuns } from "@/server/runs";
import {
  listRunPage,
  parseRunPageQuery,
  type RunPage,
  type RunPageItem,
  type RunPageQuery,
} from "@/server/runs-page";
import { NEW_RUN_HREF } from "@/lib/runs/new-run";

export const maxDuration = 300;

export const metadata: Metadata = { title: "Runs" };

function duration(run: RunPageItem): string {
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

function title(run: RunPageItem): string {
  return run.name.title ?? `${missionLabel(run.mission)} ${run.id.slice(0, 8)}`;
}

function filtered(query: RunPageQuery): boolean {
  return (
    (query.q !== undefined && query.q !== "") ||
    query.status !== undefined ||
    query.kind !== undefined ||
    query.since !== undefined
  );
}

function pageHref(
  raw: Record<string, string | string[] | undefined>,
  before: string | null,
): string {
  const next = new URLSearchParams();
  for (const key of ["q", "status", "kind", "since"]) {
    const value = raw[key];
    const text = Array.isArray(value) ? value[0] : value;
    if (text !== undefined && text !== "") next.set(key, text);
  }
  if (before !== null) next.set("before", before);
  const search = next.toString();
  return search === "" ? "/runs" : `/runs?${search}`;
}

function StatusBadge({ run }: { run: RunPageItem }) {
  const status = runStatusLabel(run.status, run.outcome);
  return <span className={`${BADGE_CLASS[status.tone]} shrink-0`}>{status.label}</span>;
}

function RunTitle({ run }: { run: RunPageItem }) {
  return (
    <span className="flex min-w-0 flex-col">
      <span className="flex min-w-0 items-center gap-2">
        <span className="title-card truncate">{title(run)}</span>
        {run.execution === "simulated" ? (
          <span className="badge badge-warning">Simulated</span>
        ) : null}
      </span>
      {run.name.detail === null ? null : (
        <span className="truncate text-xs text-text-muted">{run.name.detail}</span>
      )}
    </span>
  );
}

const EMPTY_PAGE: RunPage = { items: [], nextCursor: null };

export default async function RunsPage({ searchParams }: PageProps<"/runs">) {
  const raw = await searchParams;
  const query = parseRunPageQuery(raw);
  const guest = await currentGuest();
  if (guest !== null) {
    const { app, session } = guest;
    after(async () => {
      const deps = apiDeps();
      for (const id of await listOpenRuns(app, session)) {
        const record = await getRunRecord(app, session.userId, id);
        if (record !== null) await reviveOrSweep(app, session.userId, record, deps);
      }
    });
  }
  const page = guest === null ? EMPTY_PAGE : await listRunPage(guest.app, guest.session, query);
  const runs = page.items;
  const now = new Date().getTime();
  const inProgress = runs.filter((run) => run.finishedAt === null).length;
  const isFiltered = filtered(query);
  const paged = query.before !== undefined;

  return (
    <PageShell>
      <RunsLiveRefresh active={inProgress > 0} />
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
              {runs.length}
              {page.nextCursor === null ? "" : "+"} run{runs.length === 1 ? "" : "s"}
              {paged ? " on this page" : ""}
              {inProgress === 0 ? "" : ` · ${String(inProgress)} in progress, updating live`}
            </span>
          )
        }
      />

      {guest === null || (!isFiltered && !paged && runs.length === 0) ? null : (
        <Suspense fallback={<div className="skeleton h-9 w-full rounded-md" />}>
          <RunsFilters />
        </Suspense>
      )}

      {runs.length === 0 ? (
        isFiltered || paged ? (
          <EmptyState
            title="No runs match"
            description="Try another search, status, kind or time range."
            action={
              <Link href="/runs" className="btn btn-secondary btn-sm">
                Clear the filters
              </Link>
            }
          />
        ) : (
          <EmptyState
            title="No runs yet"
            description="Paste a company URL, a GitHub repository or a goal on the home page to start a run."
            action={
              <Link href={NEW_RUN_HREF} className="btn btn-secondary btn-sm">
                Start a run
              </Link>
            }
          />
        )
      ) : (
        <div className="@container flex flex-col gap-4">
          <ul
            aria-label="Runs, newest first"
            className="card stagger divide-y divide-border overflow-hidden @2xl:hidden"
          >
            {runs.map((run) => (
              <li key={run.id}>
                <Link
                  href={`/runs/${run.id}`}
                  className="flex items-center gap-3 px-4 py-3.5 transition-colors hover:bg-surface-2/60"
                >
                  <span className="flex min-w-0 flex-1 flex-col gap-1">
                    <RunTitle run={run} />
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
                  <StatusBadge run={run} />
                  <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-text-subtle" />
                </Link>
              </li>
            ))}
          </ul>

          <div className="table-wrap hidden @2xl:block">
            <table className="table-ui">
              <caption className="sr-only">Runs, newest first</caption>
              <thead>
                <tr>
                  <th scope="col" className="w-[42%]">
                    Run
                  </th>
                  <th scope="col">Kind</th>
                  <th scope="col">Status</th>
                  <th scope="col">Duration</th>
                  <th scope="col" className="text-right">
                    Created
                  </th>
                </tr>
              </thead>
              <tbody>
                {runs.map((run) => (
                  <tr key={run.id}>
                    <td className="max-w-0 align-middle">
                      <Link
                        href={`/runs/${run.id}`}
                        className="block min-w-0 transition-colors hover:text-accent"
                      >
                        <RunTitle run={run} />
                      </Link>
                    </td>
                    <td className="align-middle text-text-muted">{missionLabel(run.mission)}</td>
                    <td className="align-middle">
                      <StatusBadge run={run} />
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
                ))}
              </tbody>
            </table>
          </div>

          {page.nextCursor === null && !paged ? null : (
            <nav aria-label="Pages of runs" className="flex items-center justify-between gap-3">
              {paged ? (
                <Link href={pageHref(raw, null)} className="btn btn-ghost btn-sm">
                  Newest runs
                </Link>
              ) : (
                <span />
              )}
              {page.nextCursor === null ? (
                <span className="text-xs text-text-subtle">No older runs</span>
              ) : (
                <Link href={pageHref(raw, page.nextCursor)} className="btn btn-secondary btn-sm">
                  Older runs
                </Link>
              )}
            </nav>
          )}
        </div>
      )}
    </PageShell>
  );
}
