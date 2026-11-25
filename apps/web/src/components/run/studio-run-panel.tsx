"use client";

import Link from "next/link";

import { studioRunSummary } from "@/lib/studio/run-summary";

import type { MissionPanelProps } from "./panels/types";
import { Chip, Eyebrow } from "./primitives";

export function StudioRunPanel({ state, running }: MissionPanelProps) {
  const summary = studioRunSummary(state);
  return (
    <section aria-labelledby="studio-run-heading" className="flex flex-col gap-4">
      <h2 id="studio-run-heading">
        <Eyebrow>Studio</Eyebrow>
      </h2>
      {summary === null ? (
        <p className="text-sm text-text-muted">
          {running
            ? "Waiting for the first build unit."
            : "This run recorded no Studio work. Nothing is shown rather than a sample."}
        </p>
      ) : (
        <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 text-sm">
          <dt className="text-text-muted">Units settled</dt>
          <dd className="tabular">
            {summary.units.settled} ({summary.units.model} by a model, {summary.units.default} by
            code, {summary.units.user} by you)
          </dd>
          <dt className="text-text-muted">Checks</dt>
          <dd className="tabular">
            {summary.checks === null
              ? "not run yet"
              : `${String(summary.checks.passed)} pass, ${String(summary.checks.failed)} fail`}
          </dd>
          <dt className="text-text-muted">Version</dt>
          <dd className="flex flex-wrap items-center gap-2">
            {summary.version === null ? (
              "not committed yet"
            ) : (
              <>
                <Link
                  href={summary.version.href}
                  className="text-text underline underline-offset-4 hover:text-accent"
                >
                  v{summary.version.number}
                </Link>
                {summary.version.badge === null ? null : (
                  <Chip tone="warning">{summary.version.badge}</Chip>
                )}
              </>
            )}
          </dd>
          {summary.ship === null ? null : (
            <>
              <dt className="text-text-muted">Ship</dt>
              <dd>
                {summary.ship.target === "share" ? "Share link" : "Pull request"}:{" "}
                {summary.ship.shipped ? "shipped" : summary.ship.status}
              </dd>
            </>
          )}
        </dl>
      )}
      <p className="text-xs text-text-subtle">
        Rebuilt from this run&rsquo;s event log. The Studio workbench shows the live preview.
      </p>
    </section>
  );
}
