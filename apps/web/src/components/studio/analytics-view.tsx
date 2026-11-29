"use client";

import type { AppAnalytics } from "@delegate/studio";
import { useCallback, useEffect, useState } from "react";

import { EmptyState, Stat } from "@/components/ui/page";
import { settingsClient } from "@/lib/studio/settings-client";
import { cn } from "@/lib/utils";

import { StudioNotice } from "./notice";

export const ANALYTICS_COPY = {
  loading: "Loading visits…",
  failed: "Visits did not load",
  empty: "No visits counted yet",
  emptyHelp:
    "Counting starts with the next visit to a share or public link, the hosted app, an embed or a static deploy.",
  noErrors: "No script errors were reported by visitors' browsers.",
  embedNote:
    "Embeds are counted when Delegate serves them, so a view of a copy cached for up to a minute is not counted.",
  sources: {
    hosted: "Hosted app",
    embed: "Embeds",
    deploy: "Your Vercel deploys",
    link: "Share and public links",
  },
} as const;

type State =
  | { kind: "loading" }
  | { kind: "error"; message: string }
  | { kind: "ready"; report: AppAnalytics };

export interface AnalyticsTotals {
  views: number;
  visitors: number;
  errors: number;
  linkViews: number;
}

export function analyticsTotals(report: AppAnalytics): AnalyticsTotals {
  return report.days.reduce<AnalyticsTotals>(
    (total, day) => ({
      views: total.views + day.views,
      visitors: total.visitors + day.visitors,
      errors: total.errors + day.errors,
      linkViews: total.linkViews + day.linkViews,
    }),
    { views: 0, visitors: 0, errors: 0, linkViews: 0 },
  );
}

const number = (value: number) => value.toLocaleString("en-GB");

export function AppAnalyticsView({ projectId }: { projectId: string }) {
  const [state, setState] = useState<State>({ kind: "loading" });
  const load = useCallback(() => {
    void settingsClient.analytics(projectId).then((result) => {
      setState(
        result.ok
          ? { kind: "ready", report: result.data }
          : { kind: "error", message: result.message },
      );
    });
  }, [projectId]);
  useEffect(() => {
    load();
  }, [load]);

  if (state.kind === "loading")
    return (
      <div role="status" aria-busy="true" className="flex min-w-0 flex-col gap-3">
        <span className="sr-only">{ANALYTICS_COPY.loading}</span>
        <span aria-hidden="true" className="grid grid-cols-2 gap-2 @md:grid-cols-4">
          {[0, 1, 2, 3].map((tile) => (
            <span key={tile} className="card flex flex-col gap-2 p-3">
              <span className="skeleton h-3 w-16" />
              <span className="skeleton h-6 w-12" />
            </span>
          ))}
        </span>
        <span aria-hidden="true" className="skeleton h-24 rounded-lg" />
      </div>
    );
  if (state.kind === "error")
    return (
      <StudioNotice
        role="alert"
        tone="danger"
        compact
        title={ANALYTICS_COPY.failed}
        action={
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => {
              setState({ kind: "loading" });
              load();
            }}
          >
            Try again
          </button>
        }
      >
        {state.message}
      </StudioNotice>
    );

  const { report } = state;
  const totals = analyticsTotals(report);
  if (totals.views + totals.linkViews + totals.errors === 0)
    return (
      <EmptyState
        className="px-4 py-6"
        title={ANALYTICS_COPY.empty}
        description={ANALYTICS_COPY.emptyHelp}
      />
    );
  return (
    <div className="flex min-w-0 animate-fade-in flex-col gap-4">
      <div className="grid min-w-0 grid-cols-2 gap-2 @md:grid-cols-4">
        <Stat className="p-3" label="Page views" value={number(totals.views)} hint="last 30 days" />
        <Stat
          className="p-3"
          label="Daily visitors"
          value={number(totals.visitors)}
          hint="each counted once a day"
        />
        <Stat
          className="p-3"
          label="Link visits"
          value={number(totals.linkViews)}
          hint="share and public links"
        />
        <Stat className="p-3" label="Script errors" value={number(totals.errors)} hint="reported" />
      </div>
      <DailyBars report={report} />
      <div className="grid min-w-0 gap-4 @lg:grid-cols-2">
        <section aria-label="Top pages" className="flex min-w-0 flex-col gap-2">
          <h4 className="title-card">Top pages</h4>
          {report.pages.length === 0 ? (
            <p className="text-xs text-text-subtle">No page views yet.</p>
          ) : (
            <ol className="flex min-w-0 flex-col divide-y divide-border rounded-lg border border-border">
              {report.pages.map((page) => (
                <li
                  key={page.path}
                  className="flex min-w-0 items-center justify-between gap-3 px-3 py-2"
                >
                  <span className="min-w-0 truncate font-mono text-xs text-text" title={page.path}>
                    {page.path}
                  </span>
                  <span className="shrink-0 text-xs text-text-muted tabular">
                    {number(page.views)}
                  </span>
                </li>
              ))}
            </ol>
          )}
          {report.sources.length === 0 ? null : (
            <p className="text-xs text-text-muted text-pretty">
              {report.sources
                .map((entry) => `${ANALYTICS_COPY.sources[entry.source]} ${number(entry.views)}`)
                .join(" · ")}
            </p>
          )}
          {report.sources.some((entry) => entry.source === "embed") ? (
            <p className="field-hint text-pretty">{ANALYTICS_COPY.embedNote}</p>
          ) : null}
        </section>
        <section aria-label="Script errors" className="flex min-w-0 flex-col gap-2">
          <h4 className="title-card">Script errors</h4>
          {report.errors.length === 0 ? (
            <p className="text-xs text-text-subtle">{ANALYTICS_COPY.noErrors}</p>
          ) : (
            <ul className="flex min-w-0 flex-col divide-y divide-border rounded-lg border border-border">
              {report.errors.map((entry) => (
                <li key={entry.message} className="flex min-w-0 flex-col gap-0.5 px-3 py-2">
                  <span className="font-mono text-xs break-words text-text">{entry.message}</span>
                  <span className="text-xs text-text-subtle tabular">
                    {number(entry.count)} {entry.count === 1 ? "time" : "times"} · last on{" "}
                    {entry.lastDay}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}

function DailyBars({ report }: { report: AppAnalytics }) {
  const [hover, setHover] = useState<number | null>(null);
  const days = report.days.map((day) => ({ ...day, total: day.views + day.linkViews }));
  const max = Math.max(1, ...days.map((day) => day.total));
  const focused = hover === null ? undefined : days[hover];
  return (
    <figure
      className="card-muted flex min-w-0 flex-col gap-2 p-3"
      aria-label="Page views per day, last 30 days"
    >
      <figcaption className="flex items-baseline justify-between gap-2 text-xs text-text-muted">
        <span>Page views per day, last 30 days</span>
        <span className="text-text tabular">
          {focused === undefined
            ? `${number(days.reduce((sum, day) => sum + day.total, 0))} in total`
            : `${focused.day}: ${number(focused.total)} views, ${number(focused.visitors)} visitors`}
        </span>
      </figcaption>
      <div
        className="flex h-20 items-end gap-0.5 border-b border-border"
        onMouseLeave={() => {
          setHover(null);
        }}
      >
        {days.map((day, index) => (
          <button
            key={day.day}
            type="button"
            aria-label={`${day.day}: ${String(day.total)} views, ${String(day.visitors)} visitors`}
            onMouseEnter={() => {
              setHover(index);
            }}
            onFocus={() => {
              setHover(index);
            }}
            onBlur={() => {
              setHover(null);
            }}
            className="flex h-full flex-1 items-end focus-visible:outline-none"
          >
            <span
              className={cn(
                "w-full rounded-t-xs transition-colors",
                hover === index ? "bg-accent" : "bg-accent/60",
              )}
              style={{
                height: day.total === 0 ? 1 : `${String(Math.max(4, (day.total / max) * 100))}%`,
              }}
            />
          </button>
        ))}
      </div>
      <div className="flex justify-between text-2xs text-text-subtle tabular">
        <span>{days[0]?.day}</span>
        <span>{days.at(-1)?.day}</span>
      </div>
      <table className="sr-only">
        <caption>Page views per day</caption>
        <thead>
          <tr>
            <th scope="col">Day</th>
            <th scope="col">Views</th>
            <th scope="col">Visitors</th>
            <th scope="col">Errors</th>
          </tr>
        </thead>
        <tbody>
          {days.map((day) => (
            <tr key={day.day}>
              <td>{day.day}</td>
              <td>{day.total}</td>
              <td>{day.visitors}</td>
              <td>{day.errors}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </figure>
  );
}
