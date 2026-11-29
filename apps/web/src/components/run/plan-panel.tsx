"use client";

import type { PlanStep } from "@delegate/runtime";
import { CornerDownRight, X } from "lucide-react";
import { useState } from "react";

import { type PlanDiffRow, planDiffRows, type PlanVersion, stepDepths } from "@/lib/runs/plan";
import { formatDuration, type PlanApprovalView, type StepView } from "@/lib/runs/run-view";
import { cn } from "@/lib/utils";

import { Chip, PanelHeading, PanelPlaceholder, panelMeta, type Tone } from "./primitives";

function StepMarker({ status, number }: { status: StepView["status"]; number: number }) {
  const base =
    "relative flex size-6 shrink-0 items-center justify-center rounded-md text-2xs font-medium tabular";
  if (status === "done") {
    return <span className={cn(base, "bg-ink text-ink-fg")}>{number}</span>;
  }
  if (status === "failed") {
    return (
      <span className={cn(base, "bg-danger-soft text-danger ring-1 ring-danger/30")}>
        <X className="size-3" strokeWidth={3} aria-hidden="true" />
      </span>
    );
  }
  if (status === "stopped") {
    return (
      <span className={cn(base, "border border-border-strong bg-surface-2 text-text-muted")}>
        {number}
      </span>
    );
  }
  if (status === "running") {
    return (
      <span className={cn(base, "bg-surface text-accent ring-2 ring-accent")}>
        <span
          aria-hidden="true"
          className="absolute inset-0 rounded-md bg-accent/25 motion-safe:animate-ping"
        />
        <span className="relative">{number}</span>
      </span>
    );
  }
  return (
    <span className={cn(base, "border border-border-strong bg-surface text-text-subtle")}>
      {number}
    </span>
  );
}

const STATUS_TEXT: Record<StepView["status"], string> = {
  pending: "Pending",
  running: "Running",
  done: "Done",
  failed: "Failed",
  stopped: "Stopped",
};

const CHANGE_STYLE: Record<PlanDiffRow["change"], string> = {
  added: "bg-success-soft ring-1 ring-success/25",
  removed: "bg-danger-soft ring-1 ring-danger/25",
  changed: "bg-warning-soft ring-1 ring-warning/25",
  same: "",
};

const CHANGE_TONE: Record<PlanDiffRow["change"], Tone> = {
  added: "success",
  removed: "danger",
  changed: "warning",
  same: "neutral",
};

const CHANGE_LABEL: Record<PlanDiffRow["change"], string> = {
  added: "added",
  removed: "removed",
  changed: "changed",
  same: "",
};

function PlanRow({
  step,
  view,
  depth,
  now,
  diff,
  number,
}: {
  step: PlanStep;
  view: StepView | null;
  depth: number;
  now: number;
  diff: PlanDiffRow | null;
  number: number;
}) {
  const status = view?.status ?? "pending";
  const duration =
    view?.durationMs ??
    (status === "running" && view?.startedAt !== null && view?.startedAt !== undefined
      ? now - Date.parse(view.startedAt)
      : null);
  const removed = diff?.change === "removed";
  const change = diff === null || diff.change === "same" ? null : diff.change;
  return (
    <li className="group/step relative flex gap-3 pb-5 last:pb-0">
      <span
        aria-hidden="true"
        className={cn(
          "absolute top-7 bottom-1 left-3 w-px -translate-x-1/2 group-last/step:hidden",
          status === "done" && !removed ? "bg-border-strong" : "bg-border",
        )}
      />
      <StepMarker status={removed ? "pending" : status} number={number} />
      <div
        className={cn(
          "flex min-w-0 flex-1 flex-col gap-1.5 rounded-md",
          change === null ? "pt-0.5" : cn("px-2.5 py-2", CHANGE_STYLE[change]),
        )}
        style={depth > 0 ? { marginLeft: `${Math.min(depth, 4) * 0.75}rem` } : undefined}
      >
        <p
          className={cn(
            "flex gap-1.5 text-sm leading-5 break-words",
            removed && "text-text-subtle line-through",
            !removed && status === "pending" ? "text-text-muted" : "text-text",
            status === "running" && "font-medium",
          )}
        >
          {depth > 0 ? (
            <CornerDownRight
              aria-hidden="true"
              className="mt-0.5 size-3.5 shrink-0 text-text-subtle"
              strokeWidth={1.5}
            />
          ) : null}
          <span className="min-w-0">{step.objective}</span>
        </p>
        <p className="flex flex-wrap items-center gap-1.5 text-xs text-text-subtle tabular">
          <span className="sr-only">Status:</span>
          <span
            className={cn(
              "font-medium",
              status === "running" && "text-accent",
              status === "failed" && "text-danger",
              status === "done" && "text-text",
            )}
          >
            {STATUS_TEXT[status]}
          </span>
          <Chip>{step.role}</Chip>
          {step.capabilities.map((capability) => (
            <Chip key={capability} className="font-mono">
              {capability}
            </Chip>
          ))}
          {duration === null ? null : <span>{formatDuration(duration)}</span>}
          <span title="Budget share">{Math.round(step.budgetShare * 100)}%</span>
          {diff !== null && diff.change !== "same" ? (
            <Chip tone={CHANGE_TONE[diff.change]}>
              {CHANGE_LABEL[diff.change]}
              {diff.fields.length > 0 ? ` · ${diff.fields.join(", ")}` : ""}
            </Chip>
          ) : null}
        </p>
        {step.inputs.length === 0 ? null : (
          <p className="truncate text-xs text-text-subtle">after {step.inputs.join(", ")}</p>
        )}
        {view?.summary === null || view?.summary === undefined ? null : (
          <p className="text-xs break-words text-text-muted">{view.summary}</p>
        )}
      </div>
    </li>
  );
}

export function PlanPanel({
  versions,
  steps,
  now,
  waiting,
  approval,
}: {
  versions: readonly PlanVersion[];
  steps: readonly StepView[];
  now: number;
  waiting: boolean;
  approval: PlanApprovalView | null;
}) {
  const latest = versions.at(-1) ?? null;
  const [chosen, setChosen] = useState<number | null>(null);
  const selected = versions.find((version) => version.version === chosen) ?? latest;
  const index = selected === null ? -1 : versions.indexOf(selected);
  const previous = index > 0 ? versions[index - 1] : undefined;
  const byId = new Map(steps.map((step) => [step.id, step]));
  const rows: { step: PlanStep; diff: PlanDiffRow | null }[] =
    selected === null
      ? []
      : previous === undefined
        ? selected.steps.map((step) => ({ step, diff: null }))
        : planDiffRows(previous.steps, selected.steps).map((row) => ({
            step: row.step,
            diff: row,
          }));
  const depths = stepDepths(selected?.steps ?? []);

  const done = steps.filter((step) => step.status === "done").length;

  return (
    <section aria-labelledby="plan-heading" className="flex flex-col gap-3">
      <PanelHeading
        id="plan-heading"
        title="Plan"
        meta={
          selected === null || selected !== latest || steps.length === 0
            ? undefined
            : `${done}/${steps.length} done`
        }
        actions={
          versions.length > 1 ? (
            <div role="group" aria-label="Plan version" className="segmented">
              {versions.map((version) => (
                <button
                  key={version.seq}
                  type="button"
                  aria-pressed={version === selected}
                  data-state={version === selected ? "active" : undefined}
                  onClick={() => {
                    setChosen(version.version);
                  }}
                  className="tab h-6.5 px-2.5 text-xs tabular"
                >
                  v{version.version}
                </button>
              ))}
            </div>
          ) : latest === null ? undefined : (
            <span className={panelMeta}>v{latest.version}</span>
          )
        }
      />
      {selected === null ? (
        <PanelPlaceholder
          waiting={waiting}
          waitingText="Waiting for the planner to propose steps…"
          emptyText="This run has no plan."
        >
          {["w-11/12", "w-3/4", "w-5/6"].map((width) => (
            <div key={width} className="flex items-center gap-3">
              <span className="skeleton size-6 shrink-0 rounded-md" />
              <span className={cn("skeleton h-4", width)} />
            </div>
          ))}
        </PanelPlaceholder>
      ) : (
        <>
          {selected.reason === null ? null : (
            <p className="card-muted px-3 py-2 text-xs text-text-muted">
              <span className="font-medium text-text">v{selected.version} · </span>
              {selected.reason}
            </p>
          )}
          {selected !== latest ? (
            <p className="text-xs text-text-subtle">
              Viewing an earlier version. Live status shows on v{latest?.version}.
            </p>
          ) : null}
          <ol className="card stagger flex flex-col p-4">
            {rows.map(({ step, diff }, position) => (
              <PlanRow
                key={`${diff?.change ?? "row"}-${step.id}`}
                step={step}
                view={selected === latest ? (byId.get(step.id) ?? null) : null}
                depth={depths.get(step.id) ?? 0}
                now={now}
                diff={diff}
                number={position + 1}
              />
            ))}
          </ol>
          {approval === null ? null : (
            <p className="text-xs text-text-subtle tabular">
              v{approval.version} {approval.auto ? "auto-approved" : "approved"} ·{" "}
              {new Date(approval.at).toLocaleTimeString()}
            </p>
          )}
        </>
      )}
    </section>
  );
}
