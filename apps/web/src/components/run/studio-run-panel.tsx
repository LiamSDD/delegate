"use client";

import { studioPath } from "@delegate/studio";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";

import { createStudioClient } from "@/lib/studio/api-client";
import { errorNotice } from "@/lib/studio/notices";
import { studioRunLinks } from "@/lib/studio/run-links";
import { studioRunSummary } from "@/lib/studio/run-summary";

import type { MissionPanelProps } from "./panels/types";
import { actionButton, Chip, emptyCard, panelTitle } from "./primitives";

export function StudioRunPanel({ events, state, running }: MissionPanelProps) {
  const summary = studioRunSummary(state);
  const links = studioRunLinks(events, state);
  const router = useRouter();
  const client = useMemo(() => createStudioClient(), []);
  const [branching, setBranching] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const branch = () => {
    const branchFrom = links?.branchFrom ?? null;
    const projectId = links?.projectId ?? null;
    if (branchFrom === null || projectId === null) return;
    setBranching(true);
    setError(null);
    void client.branchProject(projectId, branchFrom).then((result) => {
      if (result.ok) {
        router.push(studioPath(result.data.projectId));
        return;
      }
      setBranching(false);
      setError(errorNotice(result.error, "branch").body);
    });
  };

  return (
    <section aria-labelledby="studio-run-heading" className="flex flex-col gap-4">
      <div className="flex min-h-8 flex-wrap items-center gap-3">
        <h2 id="studio-run-heading" className={panelTitle}>
          Studio
        </h2>
        {links === null ? null : (
          <span className="ml-auto flex flex-wrap gap-2">
            <Link href={links.workbenchHref} className={actionButton}>
              Open in the workbench
            </Link>
            {links.branchFrom === null ? null : (
              <button
                type="button"
                className={actionButton}
                onClick={branch}
                disabled={branching}
                title="Studio's form of fork: a new project that starts from this version"
              >
                {branching ? "Branching…" : "Branch into a new project"}
              </button>
            )}
          </span>
        )}
      </div>
      {summary === null ? (
        <div className={emptyCard}>
          <p>
            {running
              ? "Waiting for the first build unit."
              : "This run recorded no Studio work. Nothing is shown rather than a sample."}
          </p>
          {running ? (
            <div aria-hidden="true" className="flex flex-col gap-2">
              <span className="skeleton h-4 w-2/3" />
              <span className="skeleton h-4 w-1/2" />
            </div>
          ) : null}
        </div>
      ) : (
        <dl className="card grid grid-cols-[auto_minmax(0,1fr)] gap-x-6 gap-y-2 p-4 text-sm">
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
                <Link href={summary.version.href} className="link tabular">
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
      {error === null ? null : (
        <p
          role="alert"
          className="rounded-lg border border-danger/30 bg-danger-soft px-3 py-2 text-sm text-danger"
        >
          {error}
        </p>
      )}
      <p className="text-xs text-text-subtle">
        Rebuilt from this run&rsquo;s event log. The Studio workbench shows the live preview. A
        Studio run is not forked: branch it into a new project instead.
      </p>
    </section>
  );
}
