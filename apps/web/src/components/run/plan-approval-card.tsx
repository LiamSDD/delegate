"use client";

import type { PlanStep } from "@delegate/runtime";
import { ArrowDown, ArrowUp, Hand } from "lucide-react";
import { useId, useState } from "react";
import { z } from "zod";

import { isBuildableStep } from "@/lib/runs/buildable";
import { BUILD_REVIEW_COPY, buildableKeys, buildOf, planStepKey } from "@/lib/runs/build-review";
import {
  budgetTotal,
  type DraftStep,
  draftFromPlan,
  draftIssues,
  draftToSteps,
  moveStep,
} from "@/lib/runs/plan";
import { cn } from "@/lib/utils";

import { BuildCell } from "./opportunity-review-card";
import { actionButton, alertBox, Chip, Eyebrow, LiveDot, primaryButton } from "./primitives";
import { type BuildActions, useBuilds } from "./use-builds";

const errorSchema = z.object({
  error: z.object({ message: z.string(), issues: z.array(z.string()).optional() }),
});

type Submission = "idle" | "approving" | "rejecting" | "sent";

export const PLAN_BUILD_COPY = {
  note: "Build writes a step as a real project now, without waiting for the plan to run.",
} as const;

export function buildableSteps(missionId: string, steps: readonly PlanStep[]): PlanStep[] {
  return steps.filter((step) => isBuildableStep(missionId, step));
}

function PlanBuildAll({
  runId,
  keys,
  actions,
}: {
  runId: string;
  keys: readonly string[];
  actions: BuildActions;
}) {
  const ready = buildableKeys(actions.state, keys);
  return (
    <button
      type="button"
      data-run={runId}
      disabled={ready.length === 0}
      onClick={() => {
        actions.buildAll(keys);
      }}
      className={actionButton}
    >
      {BUILD_REVIEW_COPY.buildAll(ready.length)}
    </button>
  );
}

export function PlanApprovalCard({
  runId,
  version,
  steps,
  missionId = "",
  buildFromSuggestions = false,
}: {
  runId: string;
  version: number;
  steps: readonly PlanStep[];
  missionId?: string;
  buildFromSuggestions?: boolean;
}) {
  const buildable = buildFromSuggestions ? buildableSteps(missionId, steps) : [];
  const buildKeys = new Map(buildable.map((step) => [step.id, planStepKey(runId, step.id)]));
  const builds = useBuilds(runId, {}, buildKeys.size > 0);
  const [draft, setDraft] = useState<DraftStep[]>(() => draftFromPlan(steps));
  const [submission, setSubmission] = useState<Submission>("idle");
  const [error, setError] = useState<string[] | null>(null);
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState("");
  const headingId = useId();
  const issues = draftIssues(steps, draft);
  const total = budgetTotal(draft);
  const edited = JSON.stringify(draftToSteps(draft)) !== JSON.stringify(steps);
  const busy = submission !== "idle";

  const update = (id: string, change: (entry: DraftStep) => DraftStep) => {
    setDraft((current) => current.map((entry) => (entry.step.id === id ? change(entry) : entry)));
  };

  const send = async (body: unknown, mode: "approving" | "rejecting") => {
    setSubmission(mode);
    setError(null);
    try {
      const response = await fetch(`/api/runs/${runId}/plan`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      if (response.ok) {
        setSubmission("sent");
        return;
      }
      const parsed = errorSchema.safeParse(await response.json().catch(() => null));
      setError(
        parsed.success
          ? [parsed.data.error.message, ...(parsed.data.error.issues ?? [])]
          : [`The server answered HTTP ${response.status}.`],
      );
    } catch {
      setError(["Could not reach the server. Try again."]);
    }
    setSubmission("idle");
  };

  return (
    <section
      aria-labelledby={headingId}
      className="@container panel overflow-hidden border-warning/40 motion-safe:animate-card-in"
    >
      <div className="flex flex-wrap items-start gap-3 border-b border-warning/20 bg-warning-soft/60 px-4 py-4 @xl:px-6">
        <div className="flex min-w-0 flex-1 flex-col gap-1.5">
          <span className="flex flex-wrap items-center gap-2">
            <Chip tone="warning">
              <Hand className="size-3" aria-hidden="true" />
              Approval needed
            </Chip>
            <Eyebrow className="tabular">plan v{version}</Eyebrow>
          </span>
          <h2 id={headingId} className="title-section">
            Review the plan before any agent starts
          </h2>
          <p className="max-w-2xl text-sm text-text-muted">
            Edit objectives, turn steps off, reorder within their dependencies or rebalance the
            budget. Capabilities and roles are fixed by the planner and enforced by the runtime.
          </p>
        </div>
        <Chip tone={edited ? "warning" : "neutral"}>{edited ? "edited" : "as proposed"}</Chip>
      </div>

      <div className="flex flex-col gap-4 px-4 py-4 @xl:px-6 @xl:py-5">
        <ol className="flex flex-col divide-y divide-border overflow-hidden rounded-lg border border-border">
          {draft.map((entry, index) => {
            const { step, enabled } = entry;
            const up = moveStep(draft, step.id, -1);
            const down = moveStep(draft, step.id, 1);
            return (
              <li
                key={step.id}
                className={cn(
                  "flex flex-col gap-2 px-3 py-3 transition-colors @2xl:flex-row @2xl:items-start",
                  enabled ? "bg-surface" : "bg-surface-2",
                )}
              >
                <div className="flex items-center gap-2.5 @2xl:pt-1">
                  <span
                    className={cn(
                      "flex size-6 shrink-0 items-center justify-center rounded-md text-2xs font-medium tabular",
                      enabled
                        ? "bg-ink text-ink-fg"
                        : "border border-border-strong text-text-subtle",
                    )}
                  >
                    {index + 1}
                  </span>
                  <label className="relative inline-flex cursor-pointer items-center">
                    <input
                      type="checkbox"
                      checked={enabled}
                      disabled={busy}
                      onChange={(event) => {
                        update(step.id, (current) => ({
                          ...current,
                          enabled: event.target.checked,
                        }));
                      }}
                      className="peer sr-only"
                    />
                    <span className="h-4 w-7 rounded-full bg-border-strong transition-colors peer-checked:bg-ink peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-focus" />
                    <span className="absolute left-0.5 size-3 rounded-full bg-surface shadow-sm transition-transform peer-checked:translate-x-3" />
                    <span className="sr-only">Run step {step.id}</span>
                  </label>
                </div>
                <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                  <label className="sr-only" htmlFor={`objective-${step.id}`}>
                    Objective for {step.id}
                  </label>
                  <textarea
                    id={`objective-${step.id}`}
                    value={step.objective}
                    disabled={!enabled || busy}
                    rows={2}
                    maxLength={500}
                    onChange={(event) => {
                      update(step.id, (current) => ({
                        ...current,
                        step: { ...current.step, objective: event.target.value },
                      }));
                    }}
                    className={cn(
                      "w-full resize-none rounded-md border border-transparent bg-transparent px-2 py-1 text-sm leading-5 text-text transition-colors hover:border-border focus:border-accent focus:outline-none disabled:cursor-not-allowed",
                      !enabled && "text-text-subtle line-through",
                    )}
                  />
                  <div className="flex flex-wrap items-center gap-1.5 px-2 text-xs text-text-subtle">
                    <Chip>{step.role}</Chip>
                    {step.capabilities.map((capability) => (
                      <Chip key={capability} className="font-mono">
                        {capability}
                      </Chip>
                    ))}
                    {step.inputs.length === 0 ? null : <span>after {step.inputs.join(", ")}</span>}
                  </div>
                </div>
                {(() => {
                  const key = buildKeys.get(step.id);
                  return key === undefined ? null : (
                    <div className="pl-8 @2xl:pt-1 @2xl:pl-0">
                      <BuildCell
                        build={buildOf(builds.state, key)}
                        label={step.objective}
                        onBuild={() => {
                          builds.build(key, { kind: "plan-step", stepId: step.id });
                        }}
                      />
                    </div>
                  );
                })()}
                <div className="flex items-center gap-1 pl-8 @2xl:pt-1 @2xl:pl-0">
                  <label className="mr-1 flex items-center gap-1 text-xs text-text-subtle">
                    <span className="sr-only">Budget share for {step.id}, percent</span>
                    <input
                      type="number"
                      min={0}
                      max={100}
                      step={1}
                      value={Math.round(step.budgetShare * 100)}
                      disabled={!enabled || busy}
                      onChange={(event) => {
                        const value = Math.min(100, Math.max(0, Number(event.target.value) || 0));
                        update(step.id, (current) => ({
                          ...current,
                          step: { ...current.step, budgetShare: value / 100 },
                        }));
                      }}
                      className="field h-7 w-16 px-2 text-right text-xs tabular"
                    />
                    %
                  </label>
                  <button
                    type="button"
                    aria-label={`Move ${step.id} up`}
                    disabled={up === null || busy}
                    title={up === null ? "Blocked by a dependency" : "Move up"}
                    onClick={() => {
                      if (up !== null) setDraft(up);
                    }}
                    className="btn btn-ghost btn-icon btn-xs"
                  >
                    <ArrowUp className="size-3.5" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    aria-label={`Move ${step.id} down`}
                    disabled={down === null || busy}
                    title={down === null ? "Blocked by a dependency" : "Move down"}
                    onClick={() => {
                      if (down !== null) setDraft(down);
                    }}
                    className="btn btn-ghost btn-icon btn-xs"
                  >
                    <ArrowDown className="size-3.5" aria-hidden="true" />
                  </button>
                </div>
              </li>
            );
          })}
        </ol>

        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs tabular">
          <span className={cn(total > 1 + 1e-9 ? "text-danger" : "text-text-muted")}>
            Budget allocated {Math.round(total * 100)}% of 100%
          </span>
          <span className="text-text-subtle">
            {draftToSteps(draft).length}/{draft.length} steps on
          </span>
        </div>

        {buildKeys.size === 0 ? null : (
          <p className="text-xs text-text-muted">{PLAN_BUILD_COPY.note}</p>
        )}
        {builds.state.error === null ? null : (
          <p role="alert" className={alertBox}>
            {builds.state.error}
          </p>
        )}

        {issues.length > 0 || error !== null ? (
          <ul role="alert" className={cn(alertBox, "flex flex-col gap-1")}>
            {[...(error ?? []), ...issues].map((issue) => (
              <li key={issue}>{issue}</li>
            ))}
          </ul>
        ) : null}

        {rejecting ? (
          <div className="flex max-w-xl animate-fade-in flex-col gap-1.5">
            <label htmlFor={`${headingId}-reason`} className="field-label">
              Reason (optional, recorded in the audit log)
            </label>
            <input
              id={`${headingId}-reason`}
              value={reason}
              maxLength={500}
              onChange={(event) => {
                setReason(event.target.value);
              }}
              className="field"
            />
          </div>
        ) : null}
      </div>

      <div className="flex flex-wrap items-center gap-2 border-t border-border bg-surface-2/60 px-4 py-3 @xl:px-6">
        {submission === "sent" ? (
          <p role="status" className="flex items-center gap-2 text-sm text-text-muted">
            <LiveDot className="text-accent" />
            Decision recorded. Waiting for the runtime to pick it up…
          </p>
        ) : rejecting ? (
          <>
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                const trimmed = reason.trim();
                void send(
                  trimmed === ""
                    ? { decision: "rejected" }
                    : { decision: "rejected", reason: trimmed },
                  "rejecting",
                );
              }}
              className="btn btn-danger btn-sm"
            >
              {submission === "rejecting" ? "Rejecting…" : "Reject plan"}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setRejecting(false);
              }}
              className={actionButton}
            >
              Back
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              disabled={busy || issues.length > 0}
              onClick={() => {
                void send(
                  edited
                    ? { decision: "approved", steps: draftToSteps(draft) }
                    : { decision: "approved" },
                  "approving",
                );
              }}
              className={primaryButton}
            >
              {submission === "approving"
                ? "Approving…"
                : edited
                  ? "Approve edited plan"
                  : "Approve plan"}
            </button>
            {buildKeys.size === 0 ? null : (
              <PlanBuildAll runId={runId} keys={[...buildKeys.values()]} actions={builds} />
            )}
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setRejecting(true);
              }}
              className={actionButton}
            >
              Reject
            </button>
            {edited ? (
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  setDraft(draftFromPlan(steps));
                }}
                className="btn btn-ghost btn-sm"
              >
                Reset edits
              </button>
            ) : null}
          </>
        )}
        <span className="basis-full text-xs text-text-subtle @xl:ml-auto @xl:basis-auto">
          Times out and rejects after 10 minutes
        </span>
      </div>
    </section>
  );
}
