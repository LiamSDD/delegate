import type {
  HealthSummary,
  ModelRole,
  ProbeFailure,
  RoleStatus,
  StatusLoad,
} from "@delegate/runtime";

import { EmptyState, PageHeader, PageShell } from "@/components/ui/page";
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
      className="card flex min-w-0 flex-col gap-4 p-4 @md:p-5"
    >
      <div className="flex min-w-0 items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-0.5">
          <h2 className="title-card">{ROLE_LABEL[status.role]}</h2>
          <p className="text-xs text-text-subtle tabular">
            {status.entries} {status.entries === 1 ? "model" : "models"} checked
          </p>
        </div>
        <p
          aria-hidden="true"
          className={cn(
            "shrink-0 text-xl font-semibold tracking-heading tabular",
            checked && status.availability !== null ? "text-text" : "text-text-subtle",
          )}
        >
          {checked && status.availability !== null ? percent(status.availability) : "–"}
        </p>
      </div>
      <div className={cn("flex min-w-0 flex-col gap-2", status.stale && "opacity-70")}>
        <AvailabilityBar status={status} />
        <p className="text-sm tabular">
          {checked && status.availability !== null
            ? `${String(status.okProbes)} of ${String(status.probes)} probes answered (${percent(status.availability)})`
            : "No probes in the last 24 hours"}
        </p>
      </div>
      <div className="mt-auto flex min-w-0 flex-col gap-1 border-t border-border pt-3 text-xs text-text-muted">
        <p className="tabular">
          {checked ? `Last checked ${status.checkedAgo}` : "Not checked yet"}
          {checked && status.stale ? <span className="text-text-subtle"> · stale</span> : null}
        </p>
        {status.lastFailure === null ? null : (
          <p className="min-w-0 break-words">
            Last failure:{" "}
            <code className="rounded-xs bg-surface-2 px-1 py-0.5 font-mono text-2xs text-text">
              {status.lastFailure.model}
            </code>
            , {FAILURE_LABEL[status.lastFailure.failure]}
          </p>
        )}
      </div>
    </li>
  );
}

export function RoleStatusList({ summary }: { summary: HealthSummary }) {
  const checked = summary.lastCheckedAt !== null;
  return (
    <div className="flex min-w-0 flex-col gap-6 @container">
      {checked ? (
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-text-muted tabular">
          <span
            aria-hidden="true"
            className={cn(
              "dot",
              summary.totalOutage
                ? "text-danger"
                : summary.stale
                  ? "text-text-subtle"
                  : "text-success",
            )}
          />
          <span>
            Last checked {summary.checkedAgo}
            {summary.stale ? <span className="text-text-subtle"> · results are stale</span> : null}
          </span>
        </p>
      ) : (
        <EmptyState
          title="No checks yet"
          description="The first check runs with the daily job or shortly after a mission finishes. Results appear here once it has run."
        />
      )}
      {summary.totalOutage ? (
        <p
          role="status"
          className="rounded-lg border border-danger/30 bg-danger-soft px-3 py-2 text-sm text-danger"
        >
          No free model answered the last check. Runs still try every model in order.
        </p>
      ) : null}
      {checked ? (
        <ul className="grid grid-cols-1 gap-4 @2xl:grid-cols-3">
          {summary.roles.map((status) => (
            <RoleRow key={status.role} status={status} />
          ))}
        </ul>
      ) : null}
      {summary.drift.length === 0 ? null : (
        <section aria-labelledby="catalogue-changes" className="flex min-w-0 flex-col gap-3">
          <h2 id="catalogue-changes" className="title-section">
            Catalogue changes
          </h2>
          <ul className="card flex min-w-0 flex-col divide-y divide-border text-sm text-text-muted">
            {summary.drift.map((warning) => (
              <li
                key={`${warning.provider}/${warning.model}`}
                className="min-w-0 px-4 py-3 break-words"
              >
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
    <PageShell>
      <PageHeader
        eyebrow="Status"
        title="Free models, last 24 hours"
        description="Measured by Delegate's own probes: one short text call and one tool call per model. Models without tool support, and providers with a daily cap or one call at a time, get the text call only. Models used only when a run can wait minutes for an answer are not checked. Checks run once a day and after missions, at most every 10 minutes."
      />
      {load.state === "ready" ? (
        <RoleStatusList summary={load.summary} />
      ) : (
        <p className="rounded-lg border border-warning/30 bg-warning-soft px-3 py-2 text-sm text-warning">
          Status is unavailable right now. Try again in a minute.
        </p>
      )}
    </PageShell>
  );
}
