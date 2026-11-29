import type { ReactNode } from "react";

import { missionLabel } from "@/lib/m2-contract";
import { cn } from "@/lib/utils";
import { VERCEL_SANDBOX_HOBBY, type WorkspaceUsage } from "@/server/control/usage";

import { formatCount, formatHours, formatSeconds, plural, utcDate, utcDateTime } from "./format";
import { textLink } from "./section";

function Tile({
  label,
  window,
  children,
  className,
}: {
  label: string;
  window: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div data-usage={label} className={cn("card flex min-w-0 flex-col gap-3 p-4", className)}>
      <div className="flex min-w-0 flex-col gap-0.5">
        <h3 className="title-card">{label}</h3>
        <p className="text-xs text-text-subtle">{window}</p>
      </div>
      {children}
    </div>
  );
}

function Figure({ value, unit }: { value: string; unit: string }) {
  return (
    <p className="flex flex-wrap items-baseline gap-x-2">
      <span className="text-xl font-semibold tracking-heading text-text tabular">{value}</span>
      <span className="text-sm text-text-muted">{unit}</span>
    </p>
  );
}

function Note({ children }: { children: ReactNode }) {
  return <p className="text-sm text-text-muted text-pretty">{children}</p>;
}

function Bar({ share }: { share: number }) {
  return (
    <span
      aria-hidden="true"
      className="mt-1.5 block h-1 w-full max-w-40 overflow-hidden rounded-full bg-surface-3"
    >
      <span
        className="block h-full rounded-full bg-accent"
        style={{ width: `${String(Math.max(share > 0 ? 2 : 0, Math.round(share * 100)))}%` }}
      />
    </span>
  );
}

function MissionTokens({ usage, total }: { usage: WorkspaceUsage; total: number }) {
  if (usage.missions.length === 0)
    return (
      <Note>
        No run started in the last {usage.windowDays} days. Each mission that runs gets a row here
        with its run count and the input and output tokens its model calls reported.
      </Note>
    );
  return (
    <div className="table-wrap">
      <table className="table-ui">
        <caption className="sr-only">Runs and tokens per mission</caption>
        <thead>
          <tr>
            <th scope="col">Mission</th>
            <th scope="col" className="text-right">
              Runs
            </th>
            <th scope="col" className="text-right">
              Tokens in
            </th>
            <th scope="col" className="text-right">
              Tokens out
            </th>
          </tr>
        </thead>
        <tbody>
          {usage.missions.map((row) => (
            <tr key={row.mission}>
              <th scope="row" className="min-w-36">
                {missionLabel(row.mission)}
                <Bar share={total === 0 ? 0 : (row.inputTokens + row.outputTokens) / total} />
              </th>
              <td className="text-right tabular">{formatCount(row.runs)}</td>
              <td className="text-right tabular">{formatCount(row.inputTokens)}</td>
              <td className="text-right tabular">{formatCount(row.outputTokens)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function UsagePanel({ usage }: { usage: WorkspaceUsage }) {
  const window = `Last ${String(usage.windowDays)} days, since ${utcDate.format(usage.since)}`;
  const { quota, fallbacks, sandbox, crawl } = usage;
  const totalTokens = usage.missions.reduce(
    (sum, row) => sum + row.inputTokens + row.outputTokens,
    0,
  );
  const mostFallbacks = Math.max(1, ...fallbacks.byReason.map((row) => row.count));
  return (
    <div className="@container flex min-w-0 flex-col gap-3">
      <div className="stagger grid grid-cols-1 gap-3 @xl:grid-cols-2">
        <Tile label="Runs started" window="Last 60 minutes, and today (UTC)">
          <Figure value={formatCount(quota.lastHour)} unit="runs started in the last 60 minutes" />
          <Note>
            {plural(quota.today, "run")} started today, since {utcDateTime.format(quota.dayStart)}{" "}
            UTC.{" "}
            {quota.lastHour === 0 && quota.today === 0
              ? "Runs you start are counted here from the run log."
              : "Counted from the run log; an Autopilot run counts through the steps it starts."}
          </Note>
        </Tile>

        <Tile label="Model fallbacks" window={window}>
          <Figure
            value={formatCount(fallbacks.total)}
            unit="times a model call moved down the chain"
          />
          {fallbacks.total === 0 ? (
            <Note>
              None recorded. When a provider is rate limited, times out or returns something
              unusable, the run falls back to the next model and the reason is counted here.
            </Note>
          ) : (
            <>
              <ul className="card-muted flex flex-col divide-y divide-border">
                {fallbacks.byReason.map((row) => (
                  <li key={row.reason} className="flex min-w-0 flex-col gap-1.5 px-3 py-2">
                    <div className="flex min-w-0 items-baseline justify-between gap-4 text-sm">
                      <span className="min-w-0 font-mono text-xs break-all text-text-muted">
                        {row.reason}
                      </span>
                      <span className="shrink-0 text-text tabular">{formatCount(row.count)}</span>
                    </div>
                    <span
                      aria-hidden="true"
                      className="block h-1 overflow-hidden rounded-full bg-surface-3"
                    >
                      <span
                        className="block h-full rounded-full bg-text-subtle"
                        style={{
                          width: `${String(Math.round((row.count / mostFallbacks) * 100))}%`,
                        }}
                      />
                    </span>
                  </li>
                ))}
              </ul>
              <Note>
                {fallbacks.exhausted === 0
                  ? "Every one found another model to continue with."
                  : `${formatCount(fallbacks.exhausted)} of them had no model left to fall back to.`}
              </Note>
            </>
          )}
        </Tile>

        <Tile label="Tokens by mission" window={window} className="@xl:col-span-2">
          {usage.missions.length === 0 ? null : (
            <Figure value={formatCount(totalTokens)} unit="tokens, input plus output" />
          )}
          <MissionTokens usage={usage} total={totalTokens} />
        </Tile>

        <Tile label="Sandbox command time" window={window}>
          <Figure
            value={formatSeconds(sandbox.seconds)}
            unit={`wall-clock, across ${plural(sandbox.commands, "sandbox command")}`}
          />
          <Note>
            {sandbox.commands === 0
              ? "No sandbox command has run. A mission that runs code in a sandbox, such as Ship-a-PR, logs each command with its duration, and the durations are summed here. "
              : null}
            Free-tier allowance: {VERCEL_SANDBOX_HOBBY.activeCpuHoursPerMonth} hours of Active CPU a
            month on Vercel Hobby (
            <a href={VERCEL_SANDBOX_HOBBY.source} rel="noreferrer" className={textLink}>
              Vercel Sandbox pricing
            </a>
            , checked {VERCEL_SANDBOX_HOBBY.checkedOn}). Wall-clock command time is not Active CPU
            {sandbox.commands === 0
              ? "."
              : `: ${formatHours(sandbox.seconds)} logged here is an upper bound on what these commands used, not a balance.`}
          </Note>
        </Tile>

        <Tile label="Crawl pages fetched" window={window}>
          <Figure value={formatCount(crawl.pages)} unit="pages fetched by crawl tools" />
          <Note>
            {crawl.pages === 0 && crawl.siteCrawls === 0
              ? "No page has been crawled. Each successful page fetch and each site crawl a run makes is counted here from its tool results."
              : `Single page fetches plus the pages of ${plural(crawl.siteCrawls, "site crawl")}, counted from successful tool results.`}
            {crawl.uncountedCrawls === 0
              ? ""
              : ` ${plural(crawl.uncountedCrawls, "site crawl")} did not report a page count and ${crawl.uncountedCrawls === 1 ? "is" : "are"} not in this figure.`}
          </Note>
        </Tile>
      </div>
      <p className="text-xs text-text-subtle">
        Every figure is summed from this workspace&apos;s run log at {utcDateTime.format(usage.now)}{" "}
        UTC. Nothing here is estimated.
      </p>
    </div>
  );
}
