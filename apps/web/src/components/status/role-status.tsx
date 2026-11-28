import type { ModelRole, ProbeFailure } from "@delegate/runtime";

import type { HealthSummary, RoleStatus, StatusLoad } from "@/lib/health/summary";
import { cn } from "@/lib/utils";

const ROLE_LABEL: Record<ModelRole, string> = {
  planner: "Planner",
  worker: "Worker",
  fast: "Fast",
};

const FAILURE_LABEL: Record<ProbeFailure, string> = {
  empty: "empty answer",
  cut_off: "ran out of probe tokens",
  wrong_answer: "wrong answer",
  invalid_tool_call: "invalid tool call",
  rate_limited: "rate limited",
  unavailable: "unavailable",
  client_error: "request refused",
  timeout: "timed out",
  network: "network error",
};

function percent(value: number): string {
  return `${(value * 100).toFixed(0)}%`;
}

function barTone(status: RoleStatus): string {
  if (status.stale || status.availability === null) return "bg-text-subtle";
  if (status.availability >= 0.9) return "bg-success";
  if (status.availability >= 0.5) return "bg-warning";
  return "bg-danger";
}

function AvailabilityBar({ status }: { status: RoleStatus }) {
  const share = status.availability ?? 0;
  return (
    <div
      role="meter"
      aria-label={`${ROLE_LABEL[status.role]} probes answered`}
      aria-valuemin={0}
      aria-valuemax={status.probes}
      aria-valuenow={status.okProbes}
      aria-valuetext={`${String(status.okProbes)} of ${String(status.probes)}`}
      className="h-1.5 w-full overflow-hidden rounded-full bg-surface-2"
    >
      <div
        className={cn("h-full rounded-full", barTone(status))}
        style={{ width: `${String(Math.round(share * 100))}%` }}
      />
    </div>
  );
}

function RoleRow({ status }: { status: RoleStatus }) {
  const checked = status.probes > 0;
  return (
    <li
      data-stale={status.stale ? "true" : undefined}
      className="grid grid-cols-1 gap-3 py-5 md:grid-cols-[9rem_minmax(0,1fr)_minmax(0,16rem)] md:items-center md:gap-6"
    >
      <div className="flex items-baseline justify-between gap-3 md:flex-col md:items-start md:gap-1">
        <h2 className="text-base font-medium">{ROLE_LABEL[status.role]}</h2>
        <p className="font-mono text-2xs text-text-subtle tabular">
          {status.entries} {status.entries === 1 ? "model" : "models"} checked
        </p>
      </div>
      <div className={cn("flex flex-col gap-2", status.stale && "opacity-70")}>
        <AvailabilityBar status={status} />
        <p className="text-sm tabular">
          {checked && status.availability !== null
            ? `${String(status.okProbes)} of ${String(status.probes)} probes answered (${percent(status.availability)})`
            : "No probes in the last 24 hours"}
        </p>
      </div>
      <div className="flex min-w-0 flex-col gap-1 text-xs text-text-muted">
        <p className="tabular">
          {checked ? `Last checked ${status.checkedAgo}` : "Not checked yet"}
          {checked && status.stale ? <span className="text-text-subtle"> · stale</span> : null}
        </p>
        {status.lastFailure === null ? null : (
          <p className="min-w-0 break-words">
            Last failure: <span className="font-mono text-text">{status.lastFailure.model}</span>,{" "}
            {FAILURE_LABEL[status.lastFailure.failure]}
          </p>
        )}
      </div>
    </li>
  );
}

export function RoleStatusList({ summary }: { summary: HealthSummary }) {
  const checked = summary.lastCheckedAt !== null;
  return (
    <div className="flex flex-col gap-8">
      {checked ? (
        <p className="font-mono text-xs text-text-muted tabular">
          Last checked {summary.checkedAgo}
          {summary.stale ? <span className="text-text-subtle"> · results are stale</span> : null}
        </p>
      ) : (
        <div className="flex flex-col items-start gap-2 rounded-lg border border-dashed border-border-strong px-5 py-6">
          <h2 className="text-base font-medium">No checks yet</h2>
          <p className="max-w-xl text-sm text-text-muted text-pretty">
            The first check runs with the daily job or shortly after a mission finishes. Results
            appear here once it has run.
          </p>
        </div>
      )}
      {summary.totalOutage ? (
        <p
          role="status"
          className="rounded-lg border border-danger/40 bg-danger-soft px-4 py-3 text-sm text-danger"
        >
          No free model answered the last check. Runs still try every model in order.
        </p>
      ) : null}
      {checked ? (
        <ul className="flex flex-col divide-y divide-border border-y border-border">
          {summary.roles.map((status) => (
            <RoleRow key={status.role} status={status} />
          ))}
        </ul>
      ) : null}
      {summary.drift.length === 0 ? null : (
        <section aria-labelledby="catalogue-changes" className="flex flex-col gap-2">
          <h2 id="catalogue-changes" className="text-sm font-medium text-text-muted">
            Catalogue changes
          </h2>
          <ul className="flex flex-col gap-1 font-mono text-xs text-text-muted">
            {summary.drift.map((warning) => (
              <li key={`${warning.provider}/${warning.model}`} className="break-words">
                {warning.message}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

export function StatusView({ load }: { load: StatusLoad }) {
  return (
    <div className="mx-auto flex max-w-content min-w-0 flex-col gap-10 px-4 pt-16 pb-24 sm:px-6 md:pt-24">
      <header className="flex flex-col gap-4">
        <p className="font-mono text-2xs tracking-label text-text-subtle uppercase">Status</p>
        <h1 className="font-serif text-display-md tracking-display text-balance">
          Free models, last 24 hours
        </h1>
        <p className="max-w-2xl text-md text-text-muted text-pretty">
          Measured by Delegate&apos;s own probes: one short text call and one tool call per model.
          Models without tool support, and providers with a daily cap or one call at a time, get the
          text call only. Models used only when a run can wait minutes for an answer are not
          checked. Checks run once a day and after missions, at most every 10 minutes.
        </p>
      </header>
      {load.state === "ready" ? (
        <RoleStatusList summary={load.summary} />
      ) : (
        <p className="rounded-lg border border-warning/40 bg-warning-soft px-4 py-3 text-sm text-warning">
          Status is unavailable right now. Try again in a minute.
        </p>
      )}
    </div>
  );
}
