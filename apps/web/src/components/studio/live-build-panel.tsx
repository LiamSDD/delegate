"use client";

import { STUDIO_COPY, type ProjectSpec } from "@delegate/studio";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";

import { checksLabel } from "@/lib/studio/labels";
import { liveBuild, PHASE_LABELS, type LiveBuild } from "@/lib/studio/live-build";
import { cn } from "@/lib/utils";

import { useRunStream } from "../run/use-run-stream";
import { badgeClass } from "./notice";

const STEP_NAMES: Record<LiveBuild["steps"][number]["id"], string> = {
  brief: "Brief",
  compose: "Compose",
  fill: "Fill",
  check: "Check",
  fix: "Fix",
  finalise: "Commit",
};

const SOURCE_LABEL = { model: "model", default: "code", user: "you" } as const;

export function LiveBuildPanel({
  runId,
  base,
  onCommitted,
  onSettled,
}: {
  runId: string;
  base: ProjectSpec | null;
  onCommitted: (versionId: string) => void;
  onSettled: (outcome: "completed" | "failed", error: string | null) => void;
}) {
  const { events, stream } = useRunStream(runId);
  const [frozen, setFrozen] = useState<ProjectSpec | null>(base);
  if (frozen === null && base !== null) setFrozen(base);
  const build = useMemo(() => liveBuild(events, frozen), [events, frozen]);
  const committed = useRef<string | null>(null);
  const settled = useRef(false);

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
    onSettled(build.phase, build.error);
  }, [build.phase, build.error, onSettled]);

  return (
    <LiveBuildView
      build={build}
      runId={runId}
      connecting={stream.phase === "connecting" && events.length === 0}
    />
  );
}

export function LiveBuildView({
  build,
  runId,
  connecting = false,
}: {
  build: LiveBuild;
  runId: string;
  connecting?: boolean;
}) {
  const working = build.phase !== "completed" && build.phase !== "failed";
  const blocks = build.blocks;
  const checks = build.checks === null ? null : checksLabel(build.checks.summary);
  return (
    <section
      aria-labelledby="live-build-heading"
      className="@container card flex min-w-0 flex-col gap-3 p-3.5"
    >
      <div className="flex min-w-0 items-center gap-2">
        <span
          className={cn(
            "size-2 shrink-0 rounded-full",
            working
              ? "bg-accent motion-safe:animate-pulse"
              : build.phase === "failed"
                ? "bg-danger"
                : "bg-success",
          )}
          aria-hidden="true"
        />
        <h3 id="live-build-heading" className="title-card min-w-0 truncate">
          {connecting ? "Connecting to the build…" : PHASE_LABELS[build.phase]}
        </h3>
        <Link href={`/runs/${runId}`} className="btn btn-ghost btn-xs -mr-1.5 ml-auto">
          Run
        </Link>
      </div>
      <div aria-live="polite" className="sr-only">
        {PHASE_LABELS[build.phase]}
        {blocks === null ? "" : `, ${String(blocks.settled)} of ${String(blocks.total)} blocks`}
      </div>
      {build.phase === "yielded" ? (
        <p className="text-sm text-text-muted text-pretty">{STUDIO_COPY.continuing}</p>
      ) : null}
      <ol className="grid grid-cols-6 gap-1" aria-label="Build steps">
        {build.steps.map((step) => (
          <li key={step.id} className="flex flex-col gap-1">
            <span
              className={cn(
                "h-1 rounded-full",
                step.status === "done"
                  ? "bg-accent"
                  : step.status === "running"
                    ? "bg-accent/50 motion-safe:animate-pulse"
                    : "bg-surface-3",
              )}
              aria-hidden="true"
            />
            <span
              className={cn(
                "truncate text-2xs",
                step.status === "pending" ? "text-text-subtle" : "text-text-muted",
                step.status === "running" ? "font-medium text-text" : "",
              )}
            >
              {STEP_NAMES[step.id]}
              <span className="sr-only">: {step.status}</span>
            </span>
          </li>
        ))}
      </ol>
      {blocks === null ? (
        <p className="text-xs text-text-muted text-pretty">
          {build.units.settled === 0
            ? "No unit has settled yet. Each block is written by its own small call and appears here as it lands."
            : "Choosing the blocks for this version."}
        </p>
      ) : (
        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5 text-sm">
            <span className="tabular">
              <span className="font-medium">{blocks.settled}</span> of {blocks.total} blocks
            </span>
            <span className="text-xs text-text-subtle tabular">
              {blocks.model} by a model · {blocks.code} by code
              {blocks.user > 0 ? ` · ${String(blocks.user)} by you` : ""}
            </span>
          </div>
          <div
            className="flex h-1.5 overflow-hidden rounded-full bg-surface-3"
            role="img"
            aria-label={`${String(blocks.model)} blocks by a model, ${String(blocks.code)} by code, ${String(blocks.total - blocks.settled)} still to write`}
          >
            <span
              className="bg-accent transition-[width] duration-250 motion-reduce:transition-none"
              style={{ width: `${String((blocks.model / blocks.total) * 100)}%` }}
            />
            <span
              className="bg-warning/70 transition-[width] duration-250 motion-reduce:transition-none"
              style={{ width: `${String((blocks.code / blocks.total) * 100)}%` }}
            />
            <span
              className="bg-text-muted/60 transition-[width] duration-250 motion-reduce:transition-none"
              style={{ width: `${String((blocks.user / blocks.total) * 100)}%` }}
            />
          </div>
        </div>
      )}
      {checks === null ? null : (
        <p className="flex flex-wrap items-center gap-2 text-sm">
          <span className="text-text-muted">Checks arrived</span>
          <span className={badgeClass(checks.tone === "success" ? "success" : "warning")}>
            {checks.text}
          </span>
          {build.checks !== null && build.checks.round > 0 ? (
            <span className="text-xs text-text-subtle tabular">fix round {build.checks.round}</span>
          ) : null}
        </p>
      )}
      {build.version === null ? null : (
        <p className="text-sm text-text-muted text-pretty">
          Version <span className="font-medium text-text tabular">v{build.version.number}</span>{" "}
          committed. The preview now shows it.
        </p>
      )}
      {build.recent.length === 0 ? null : (
        <div className="flex flex-col gap-1 border-t border-border pt-2.5">
          <p className="eyebrow">Latest units</p>
          <ul className="flex flex-col">
            {build.recent.map((unit) => (
              <li
                key={unit.unitId}
                className="grid grid-cols-[4.5rem_minmax(0,1fr)_auto] items-center gap-2 border-t border-border py-1.5 text-xs first:border-0 motion-safe:animate-card-in"
              >
                <span className="truncate text-text-subtle">{unit.kind}</span>
                <span
                  className="truncate font-mono text-2xs text-text-muted"
                  title={unit.servedBy ?? undefined}
                >
                  {unit.target ?? "project"}
                  {unit.failures > 0 ? ` · ${String(unit.failures)} retries` : ""}
                </span>
                <span
                  className={badgeClass(
                    unit.source === "model"
                      ? "accent"
                      : unit.source === "default"
                        ? "warning"
                        : "neutral",
                  )}
                >
                  {SOURCE_LABEL[unit.source]}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {build.fallbacks > 0 ? (
        <p className="text-xs text-text-subtle tabular text-pretty">
          {build.fallbacks} model fallback{build.fallbacks === 1 ? "" : "s"} so far; blocks no model
          could write keep a labelled default.
        </p>
      ) : null}
    </section>
  );
}
