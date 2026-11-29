"use client";

import { forkableSteps, MAX_FORK_OBJECTIVE_CHARS, type RunEvent } from "@delegate/runtime";
import { GitFork, RefreshCw, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useId, useMemo, useState } from "react";

import { forkRun } from "@/lib/runs/fork";
import { cn } from "@/lib/utils";

import { actionButton, Chip, Eyebrow, primaryButton } from "./primitives";

export function ForkButton({ onOpen, disabled }: { onOpen: () => void; disabled?: boolean }) {
  return (
    <button type="button" className={actionButton} onClick={onOpen} disabled={disabled}>
      <GitFork aria-hidden="true" />
      Fork
    </button>
  );
}

export function ForkPanel({
  runId,
  events,
  onClose,
}: {
  runId: string;
  events: readonly RunEvent[];
  onClose: () => void;
}) {
  const router = useRouter();
  const steps = useMemo(() => {
    try {
      return forkableSteps(events);
    } catch {
      return [];
    }
  }, [events]);
  const [stepId, setStepId] = useState<string | null>(steps.at(-1)?.id ?? null);
  const chosen = steps.find((step) => step.id === stepId) ?? null;
  const [objectives, setObjectives] = useState<Record<string, string>>({});
  const objective = chosen === null ? "" : (objectives[chosen.id] ?? chosen.objective);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const objectiveId = useId();
  const groupId = useId();

  const submit = () => {
    if (chosen === null) return;
    setPending(true);
    setError(null);
    const trimmed = objective.trim();
    void forkRun(runId, {
      stepId: chosen.id,
      ...(trimmed === "" || trimmed === chosen.objective ? {} : { objective: trimmed }),
    }).then((result) => {
      if (result.ok) {
        router.push(`/runs/${result.runId}`);
        return;
      }
      setPending(false);
      setError(result.message);
    });
  };

  return (
    <section
      aria-labelledby={`${groupId}-title`}
      data-print="hide"
      className="@container panel animate-fade-in overflow-hidden"
    >
      <div className="flex items-start gap-3 border-b border-border px-4 py-4 @xl:px-5">
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <Eyebrow>Fork from step</Eyebrow>
          <h2 id={`${groupId}-title`} className="title-section">
            Re-run from a step in a new run
          </h2>
          <p className="max-w-2xl text-sm text-text-muted">
            Events before the chosen step are copied from this run’s log, so earlier steps are
            reused where the mission can restore them. The chosen step and everything after it run
            again. This run is not changed.
          </p>
        </div>
        <button type="button" onClick={onClose} className="btn btn-ghost btn-icon btn-sm">
          <X className="size-4" aria-hidden="true" />
          <span className="sr-only">Close fork panel</span>
        </button>
      </div>

      {steps.length === 0 ? (
        <p className="px-4 py-4 text-sm text-text-muted @xl:px-5">
          No step in this run finished, so there is nothing to fork from.
        </p>
      ) : (
        <>
          <div className="flex flex-col gap-5 px-4 py-4 @xl:px-5">
            <fieldset className="flex flex-col gap-2">
              <legend className="field-label mb-2">Step</legend>
              <div className="stagger grid grid-cols-1 gap-2 @2xl:grid-cols-2">
                {steps.map((step, index) => (
                  <label
                    key={step.id}
                    className={cn(
                      "flex cursor-pointer items-start gap-3 rounded-lg border px-3 py-2.5 transition-colors",
                      step.id === stepId
                        ? "border-ink bg-surface shadow-xs"
                        : "border-border bg-surface hover:border-border-strong",
                    )}
                  >
                    <input
                      type="radio"
                      name={`${groupId}-step`}
                      value={step.id}
                      checked={step.id === stepId}
                      onChange={() => {
                        setStepId(step.id);
                      }}
                      className="mt-1 accent-[var(--ink)]"
                    />
                    <span className="flex min-w-0 flex-1 flex-col gap-1">
                      <span className="flex flex-wrap items-center gap-2">
                        <span className="text-xs text-text-subtle tabular">
                          {String(index + 1).padStart(2, "0")}
                        </span>
                        <span className="font-mono text-xs font-medium break-all text-text">
                          {step.id}
                        </span>
                        <Chip tone={step.outcome === "succeeded" ? "success" : "danger"}>
                          {step.outcome === "succeeded" ? "done" : "failed"}
                        </Chip>
                      </span>
                      <span className="text-sm break-words text-text-muted">{step.objective}</span>
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>

            <div className="flex flex-col gap-1.5">
              <label htmlFor={objectiveId} className="field-label">
                Objective for {chosen?.id ?? "the step"} (optional edit)
              </label>
              <textarea
                id={objectiveId}
                value={objective}
                maxLength={MAX_FORK_OBJECTIVE_CHARS}
                rows={3}
                disabled={chosen === null}
                onChange={(event) => {
                  if (chosen === null) return;
                  setObjectives((current) => ({ ...current, [chosen.id]: event.target.value }));
                }}
                className="field field-area"
              />
              {chosen !== null && objective.trim() !== chosen.objective ? (
                <p className="field-hint">
                  Recorded in the fork’s log as a plan revision of {chosen.id}.
                </p>
              ) : null}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 border-t border-border bg-surface-2/60 px-4 py-3 @xl:px-5">
            <button
              type="button"
              className={primaryButton}
              disabled={pending || chosen === null}
              onClick={submit}
            >
              {pending ? (
                <RefreshCw className="size-3.5 motion-safe:animate-spin" aria-hidden="true" />
              ) : null}
              {pending ? "Forking…" : `Fork from ${chosen?.id ?? "step"}`}
            </button>
            <button type="button" className={actionButton} onClick={onClose} disabled={pending}>
              Cancel
            </button>
            {error === null ? null : (
              <span role="alert" className="text-xs text-danger">
                {error}
              </span>
            )}
          </div>
        </>
      )}
    </section>
  );
}
