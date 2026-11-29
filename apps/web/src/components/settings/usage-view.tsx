import Link from "next/link";
import type { ReactNode } from "react";

import { Stat } from "@/components/ui/page";
import { NEW_RUN_HREF } from "@/lib/runs/new-run";
import { cn } from "@/lib/utils";
import {
  type ModelUsage,
  USAGE_WINDOWS,
  type UsageMetrics,
  type UsageReport,
  type UsageWindow,
} from "@/server/usage/report";

import { SettingsBody, SettingsEmpty } from "./section";
import { SettingsFrame, SettingsSection } from "./settings-frame";

export const USAGE_TITLE = "Usage";
export const USAGE_SUMMARY =
  "What this workspace's runs used, counted from each run's event log: runs, model calls, tokens, fallbacks to another model and run time. Studio chat and plan answers are not runs, so they are not counted here. No prices are shown.";

const count = new Intl.NumberFormat("en-GB");
const compact = new Intl.NumberFormat("en-GB", { notation: "compact", maximumFractionDigits: 1 });
const dayFormat = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeZone: "UTC" });

export function formatDuration(ms: number): string {
  const seconds = Math.round(ms / 1000);
  if (seconds < 60) return `${String(seconds)} s`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${String(minutes)} min`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest === 0 ? `${String(hours)} h` : `${String(hours)} h ${String(rest)} min`;
}

function tokens(metrics: Pick<UsageMetrics, "inputTokens" | "outputTokens">): string {
  return compact.format(metrics.inputTokens + metrics.outputTokens);
}

function WindowPicker({ current }: { current: UsageWindow }) {
  return (
    <nav aria-label="Time window" className="segmented w-fit">
      {USAGE_WINDOWS.map((days) => (
        <Link
          key={days}
          href={`/settings/usage?days=${String(days)}`}
          aria-current={days === current ? "page" : undefined}
          className={cn(
            "inline-flex h-7 items-center rounded-md px-3 text-xs font-medium transition-colors",
            days === current
              ? "bg-surface text-text shadow-xs ring-1 ring-border"
              : "text-text-muted hover:text-text",
          )}
        >
          {days} days
        </Link>
      ))}
    </nav>
  );
}

function Table({ head, children }: { head: readonly string[]; children: ReactNode }) {
  return (
    <div className="table-wrap">
      <table className="table-ui">
        <thead>
          <tr>
            {head.map((label, index) => (
              <th key={label} scope="col" className={index === 0 ? "text-left" : "text-right"}>
                {label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}

function Num({ children }: { children: ReactNode }) {
  return <td className="text-right whitespace-nowrap tabular">{children}</td>;
}

function MetricCells({ metrics }: { metrics: UsageMetrics }) {
  return (
    <>
      <Num>{count.format(metrics.runs)}</Num>
      <Num>{count.format(metrics.modelCalls)}</Num>
      <Num>
        {tokens(metrics)}
        {metrics.estimatedCalls > 0 ? <span className="text-text-subtle"> est.</span> : null}
      </Num>
      <Num>{count.format(metrics.fallbacks)}</Num>
      <Num>{formatDuration(metrics.runTimeMs)}</Num>
    </>
  );
}

const METRIC_HEAD = ["Runs", "Model calls", "Tokens", "Fallbacks", "Run time"] as const;

function ModelRow({ row }: { row: ModelUsage }) {
  return (
    <tr>
      <td className="min-w-0">
        <span className="block font-mono text-xs break-all text-text">{row.model}</span>
        <span className="text-xs text-text-subtle">
          {row.provider}
          {row.ownKeyCalls > 0 ? ` · ${count.format(row.ownKeyCalls)} on your key` : ""}
        </span>
      </td>
      <Num>{count.format(row.runs)}</Num>
      <Num>{count.format(row.modelCalls)}</Num>
      <Num>
        {compact.format(row.inputTokens)} in · {compact.format(row.outputTokens)} out
        {row.estimatedCalls > 0 ? <span className="text-text-subtle"> est.</span> : null}
      </Num>
      <Num>{count.format(row.fallbacksFrom)}</Num>
    </tr>
  );
}

export function UsageView({
  report,
  hasWorkspace,
}: {
  report: UsageReport | null;
  hasWorkspace: boolean;
}) {
  const windowDays = report?.windowDays ?? 30;
  const estimated = report !== null && report.totals.estimatedCalls > 0;
  return (
    <SettingsFrame current="/settings/usage" title={USAGE_TITLE} summary={USAGE_SUMMARY} wide>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <WindowPicker current={windowDays} />
        {report === null ? null : (
          <p className="text-xs text-text-subtle tabular">
            Runs started {dayFormat.format(report.since)} to {dayFormat.format(report.now)} (UTC)
          </p>
        )}
      </div>

      {!hasWorkspace || report === null || report.totals.runs === 0 ? (
        <SettingsBody>
          <SettingsEmpty
            title={
              hasWorkspace ? `No runs in the last ${String(windowDays)} days` : "No workspace yet"
            }
            action={
              <Link href={NEW_RUN_HREF} className="btn btn-secondary btn-sm">
                Start a run
              </Link>
            }
          >
            {hasWorkspace
              ? "Usage appears here as soon as a run, a build or an agent starts. Try a longer window to see older runs."
              : "Delegate creates a workspace with your first run or project, kept in this browser. Its usage will be listed here."}
          </SettingsEmpty>
        </SettingsBody>
      ) : (
        <>
          <div className="stagger grid grid-cols-2 gap-3 @2xl:grid-cols-5">
            <Stat label="Runs" value={count.format(report.totals.runs)} />
            <Stat label="Model calls" value={count.format(report.totals.modelCalls)} />
            <Stat
              label="Tokens"
              value={tokens(report.totals)}
              hint={`${compact.format(report.totals.inputTokens)} in · ${compact.format(report.totals.outputTokens)} out`}
            />
            <Stat
              label="Fallbacks"
              value={count.format(report.totals.fallbacks)}
              hint="Calls moved to another model"
            />
            <Stat label="Run time" value={formatDuration(report.totals.runTimeMs)} />
          </div>

          <SettingsSection
            id="projects"
            title="By project"
            lede="Every build and change of a Studio project, added up."
          >
            {report.projects.length === 0 ? (
              <SettingsBody>
                <SettingsEmpty>No Studio project ran in this window.</SettingsEmpty>
              </SettingsBody>
            ) : (
              <SettingsBody>
                <Table head={["Project", ...METRIC_HEAD]}>
                  {report.projects.map((row) => (
                    <tr key={row.projectId}>
                      <td className="min-w-0">
                        {row.name === null ? (
                          <span className="text-text-muted">Deleted project</span>
                        ) : (
                          <Link href={`/studio/${row.projectId}`} className="link break-words">
                            {row.name}
                          </Link>
                        )}
                        {row.kind === null ? null : (
                          <span className="block text-xs text-text-subtle">
                            {row.kind === "app" ? "App" : "Site"}
                          </span>
                        )}
                      </td>
                      <MetricCells metrics={row} />
                    </tr>
                  ))}
                </Table>
              </SettingsBody>
            )}
          </SettingsSection>

          <SettingsSection
            id="models"
            title="By model"
            lede="Which models did the work. Fallbacks count the calls that moved away from a model, for example when it was rate limited."
          >
            {report.models.length === 0 ? (
              <SettingsBody>
                <SettingsEmpty>No model call was recorded in this window.</SettingsEmpty>
              </SettingsBody>
            ) : (
              <SettingsBody>
                <Table head={["Model", "Runs", "Calls", "Tokens", "Fallbacks"]}>
                  {report.models.map((row) => (
                    <ModelRow key={`${row.provider}/${row.model}`} row={row} />
                  ))}
                </Table>
              </SettingsBody>
            )}
          </SettingsSection>

          {report.missions.length === 0 ? null : (
            <SettingsSection
              id="missions"
              title="Other runs"
              lede="Runs that do not belong to a Studio project, by mission."
            >
              <SettingsBody>
                <Table head={["Mission", ...METRIC_HEAD]}>
                  {report.missions.map((row) => (
                    <tr key={row.mission}>
                      <td className="min-w-0 break-words">{row.label}</td>
                      <MetricCells metrics={row} />
                    </tr>
                  ))}
                </Table>
              </SettingsBody>
            </SettingsSection>
          )}

          {estimated ? (
            <p className="text-xs text-text-subtle text-pretty">
              est.: some providers did not report token counts, so those calls are estimated from
              the length of the text, as each run event records.
            </p>
          ) : null}
        </>
      )}
    </SettingsFrame>
  );
}
