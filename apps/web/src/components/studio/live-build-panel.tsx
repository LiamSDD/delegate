"use client";

import { STUDIO_COPY, type ProjectSpec } from "@delegate/studio";
import Link from "next/link";
import { useEffect, useId, useMemo, useRef, useState } from "react";

import { useNow } from "@/components/run/primitives";
import { checksLabel } from "@/lib/studio/labels";
import { liveBuild, PHASE_LABELS, type LiveBuild } from "@/lib/studio/live-build";

import { useRunStream } from "../run/use-run-stream";
import { StepIcon, StepLine, type StepStatus } from "./chat/messages";

type StepId = LiveBuild["steps"][number]["id"];
type Progress = LiveBuild["steps"][number]["status"];

const STEP_COPY: Record<StepId, Record<Progress, string>> = {
  brief: {
    pending: "Read your request",
    running: "Reading your request",
    done: "Read your request",
  },
  compose: {
    pending: "Choose the blocks",
    running: "Choosing the blocks",
    done: "Chose the blocks",
  },
  fill: { pending: "Write each block", running: "Writing blocks", done: "Wrote every block" },
  check: {
    pending: "Check the exact files",
    running: "Checking the exact files",
    done: "Checked the files",
  },
  fix: {
    pending: "Fix what the checks found",
    running: "Fixing what the checks found",
    done: "Fixed what the checks found",
  },
  finalise: {
    pending: "Commit the version",
    running: "Committing the version",
    done: "Committed the version",
  },
};

const SOURCE_LABEL = { model: "model", default: "code", user: "you" } as const;

export interface BlockTarget {
  pageId: string;
  blockId: string;
}

function parseTarget(target: string | null): BlockTarget | null {
  if (target === null) return null;
  const [pageId, blockId] = target.split("/");
  if (pageId === undefined || blockId === undefined || pageId === "" || blockId === "") return null;
  return { pageId, blockId };
}

function elapsedLabel(ms: number): string {
  const seconds = Math.max(0, Math.round(ms / 1000));
  if (seconds < 60) return `${String(seconds)}s`;
  const minutes = Math.floor(seconds / 60);
  return `${String(minutes)}m ${String(seconds % 60).padStart(2, "0")}s`;
}

export function LiveBuildPanel({
  runId,
  base,
  onCommitted,
  onSettled,
  onFocusBlock,
  onProgress,
}: {
  runId: string;
  base: ProjectSpec | null;
  onCommitted: (versionId: string) => void;
  onSettled: (
    outcome: "completed" | "failed",
    error: string | null,
    result: { runId: string; summary: string | null; committed: boolean },
  ) => void;
  onFocusBlock?: (target: BlockTarget) => void;
  onProgress?: (settled: number) => void;
}) {
  const { events, stream } = useRunStream(runId);
  const [frozen, setFrozen] = useState<ProjectSpec | null>(base);
  if (frozen === null && base !== null) setFrozen(base);
  const build = useMemo(() => liveBuild(events, frozen), [events, frozen]);
  const committed = useRef<string | null>(null);
  const settled = useRef(false);
  const progress = useRef(onProgress);
  useEffect(() => {
    progress.current = onProgress;
  });
  const landed = build.units.settled;
  useEffect(() => {
    progress.current?.(landed);
  }, [landed]);

  useEffect(() => {
    const versionId = build.version?.versionId ?? null;
    if (versionId === null || committed.current === versionId) return;
    committed.current = versionId;
    onCommitted(versionId);
  }, [build.version, onCommitted]);

  useEffect(() => {
    if (settled.current) return;
    if (build.phase !== "completed" && build.phase !== "failed") return;
    settled.current = true;
    onSettled(build.phase, build.error, {
      runId,
      summary: build.summary,
      committed: build.version !== null,
    });
  }, [build.phase, build.error, build.summary, build.version, onSettled, runId]);

  return (
    <LiveBuildView
      build={build}
      runId={runId}
      connecting={stream.phase === "connecting" && events.length === 0}
      startedAt={events[0]?.at ?? null}
      lastAt={events.at(-1)?.at ?? null}
      {...(onFocusBlock === undefined ? {} : { onFocusBlock })}
    />
  );
}

function stepStatus(
  step: LiveBuild["steps"][number],
  build: LiveBuild,
  failed: boolean,
): StepStatus {
  if (step.status === "running") return failed ? "failed" : "running";
  if (step.status === "done" && step.id === "check" && build.checks !== null)
    return checksLabel(build.checks.summary)?.tone === "warning" ? "warning" : "done";
  return step.status;
}

function stepText(step: LiveBuild["steps"][number], build: LiveBuild): string {
  if (step.status === "done") {
    if (step.id === "compose" && build.blocks !== null)
      return `Chose ${String(build.blocks.total)} ${build.blocks.total === 1 ? "block" : "blocks"}`;
    if (step.id === "fill" && build.blocks !== null)
      return `Wrote ${String(build.blocks.total)} ${build.blocks.total === 1 ? "block" : "blocks"}`;
    if (step.id === "check" && build.checks !== null)
      return `Checked the files: ${checksLabel(build.checks.summary)?.text ?? "done"}`;
    if (step.id === "finalise" && build.version !== null)
      return `Committed v${String(build.version.number)}`;
  }
  return STEP_COPY[step.id][step.status];
}

export function LiveBuildView({
  build,
  runId,
  connecting = false,
  startedAt = null,
  lastAt = null,
  onFocusBlock,
}: {
  build: LiveBuild;
  runId: string;
  connecting?: boolean;
  startedAt?: string | null;
  lastAt?: string | null;
  onFocusBlock?: (target: BlockTarget) => void;
}) {
  const headingId = useId();
  const working = build.phase !== "completed" && build.phase !== "failed";
  const failed = build.phase === "failed";
  const now = useNow(working && startedAt !== null, 1_000);
  const started = startedAt === null ? null : Date.parse(startedAt);
  const ended = working || lastAt === null ? now : Date.parse(lastAt);
  const elapsed = started === null ? null : elapsedLabel(ended - started);
  const blocks = build.blocks;
  const steps = build.steps.filter(
    (step) => step.id !== "fix" || step.status !== "pending" || (build.checks?.round ?? 0) > 0,
  );
  return (
    <section
      aria-labelledby={headingId}
      className="flex min-w-0 motion-safe:animate-rise-in flex-col"
    >
      <div aria-live="polite" className="sr-only">
        {PHASE_LABELS[build.phase]}
        {blocks === null ? "" : `, ${String(blocks.settled)} of ${String(blocks.total)} blocks`}
      </div>
      <div className="min-w-0 rounded-xl border border-border bg-surface">
        <div className="flex min-w-0 items-center gap-2.5 px-3 py-2.5">
          <StepIcon status={working ? "running" : failed ? "failed" : "done"} />
          <h3 id={headingId} className="min-w-0 flex-1 truncate text-sm font-medium text-text">
            {connecting ? "Connecting to the build…" : PHASE_LABELS[build.phase]}
          </h3>
          {elapsed === null ? null : (
            <span className="shrink-0 text-xs text-text-subtle tabular">{elapsed}</span>
          )}
          <Link href={`/runs/${runId}`} className="btn btn-ghost btn-xs -mr-1 text-text-muted">
            Details
          </Link>
        </div>
        <ol aria-label="Build steps" className="flex flex-col border-t border-border px-3 py-1.5">
          {steps.map((step) => (
            <StepLine
              key={step.id}
              status={stepStatus(step, build, failed)}
              detail={
                step.id === "fill" && step.status !== "pending" ? (
                  <FillDetail
                    build={build}
                    {...(onFocusBlock === undefined ? {} : { onFocusBlock })}
                  />
                ) : null
              }
            >
              {stepText(step, build)}
            </StepLine>
          ))}
        </ol>
        {build.phase === "yielded" ? (
          <p className="border-t border-border px-3 py-2 text-xs text-text-muted text-pretty">
            {STUDIO_COPY.continuing}
          </p>
        ) : null}
        {build.fallbacks > 0 ? (
          <p className="border-t border-border px-3 py-2 text-xs text-text-subtle tabular text-pretty">
            {build.fallbacks} model fallback{build.fallbacks === 1 ? "" : "s"} so far; blocks no
            model could write keep a labelled default.
          </p>
        ) : null}
      </div>
    </section>
  );
}

function FillDetail({
  build,
  onFocusBlock,
}: {
  build: LiveBuild;
  onFocusBlock?: (target: BlockTarget) => void;
}) {
  const blocks = build.blocks;
  return (
    <div className="flex min-w-0 flex-col gap-2 pb-1">
      {blocks === null ? null : (
        <div className="flex flex-col gap-1.5">
          <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5 text-xs text-text-muted tabular">
            <span>
              <span className="font-medium text-text">{blocks.settled}</span> of {blocks.total}{" "}
              blocks
            </span>
            <span className="text-text-subtle">
              {blocks.model} by a model · {blocks.code} by code
              {blocks.user > 0 ? ` · ${String(blocks.user)} by you` : ""}
            </span>
          </div>
          <div
            className="flex h-1 overflow-hidden rounded-full bg-surface-3"
            role="img"
            aria-label={`${String(blocks.model)} blocks by a model, ${String(blocks.code)} by code, ${String(blocks.total - blocks.settled)} still to write`}
          >
            <span
              className="bg-accent transition-[width] duration-300 ease-out"
              style={{ width: `${String((blocks.model / blocks.total) * 100)}%` }}
            />
            <span
              className="bg-warning/70 transition-[width] duration-300 ease-out"
              style={{ width: `${String((blocks.code / blocks.total) * 100)}%` }}
            />
            <span
              className="bg-text-muted/60 transition-[width] duration-300 ease-out"
              style={{ width: `${String((blocks.user / blocks.total) * 100)}%` }}
            />
          </div>
        </div>
      )}
      {build.recent.length === 0 ? null : (
        <ul aria-label="Latest blocks" className="-mx-1.5 flex flex-col">
          {build.recent.map((unit) => {
            const target = parseTarget(unit.target);
            const label = (
              <>
                <span className="min-w-0 flex-1 truncate text-xs text-text-muted">
                  {unit.label}
                  {unit.failures > 0 ? (
                    <span className="text-text-subtle">
                      {` · ${String(unit.failures)} ${unit.failures === 1 ? "retry" : "retries"}`}
                    </span>
                  ) : null}
                </span>
                <span className="shrink-0 text-2xs text-text-subtle">
                  by {SOURCE_LABEL[unit.source]}
                </span>
              </>
            );
            return (
              <li key={unit.unitId} className="min-w-0 motion-safe:animate-fade-in">
                {target === null || onFocusBlock === undefined ? (
                  <span
                    className="flex min-w-0 items-center gap-2 px-1.5 py-1"
                    title={unit.servedBy ?? undefined}
                  >
                    {label}
                  </span>
                ) : (
                  <button
                    type="button"
                    title={`Show ${unit.target ?? ""} in the preview`}
                    onClick={() => {
                      onFocusBlock(target);
                    }}
                    className="flex w-full min-w-0 items-center gap-2 rounded-md px-1.5 py-1 text-left transition-colors duration-150 hover:bg-surface-2"
                  >
                    {label}
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
