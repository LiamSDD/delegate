"use client";

import { useEffect, useState } from "react";

import { listAgentWorkflows, listWorkflowRuns, type WorkflowView } from "./client";
import { type LastRun, type LastRuns, WorkflowsView } from "./workflows-view";

function lastRunOf(runs: Awaited<ReturnType<typeof listWorkflowRuns>>): LastRun | null {
  const [latest] = runs;
  return latest === undefined
    ? null
    : { status: latest.status, at: latest.startedAt ?? latest.createdAt };
}

export function AgentWorkflowsTab({ agentId, agentName }: { agentId: string; agentName: string }) {
  const [workflows, setWorkflows] = useState<WorkflowView[] | null>(null);
  const [lastRuns, setLastRuns] = useState<LastRuns | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    listAgentWorkflows(agentId).then(
      (list) => {
        if (!live) return;
        setWorkflows(list);
        void Promise.all(
          list.map((workflow) =>
            listWorkflowRuns(workflow.id).then(
              (runs) => [workflow.id, lastRunOf(runs)] as const,
              () => null,
            ),
          ),
        ).then((entries) => {
          if (live)
            setLastRuns(
              Object.fromEntries(entries.flatMap((entry) => (entry === null ? [] : [entry]))),
            );
        });
      },
      (reason: unknown) => {
        if (live) setError(reason instanceof Error ? reason.message : "Workflows could not load.");
      },
    );
    return () => {
      live = false;
    };
  }, [agentId]);
  if (error !== null)
    return (
      <p
        role="alert"
        className="rounded-lg border border-danger/30 bg-danger-soft px-3 py-2 text-sm text-danger"
      >
        {error}
      </p>
    );
  if (workflows === null)
    return (
      <div aria-busy="true" className="flex flex-col gap-4">
        <span className="sr-only">Loading workflows…</span>
        <span aria-hidden="true" className="skeleton h-6 w-32" />
        <span aria-hidden="true" className="skeleton h-4 w-full max-w-xl" />
        <div aria-hidden="true" className="auto-grid [--auto-grid-min:17rem]">
          {[0, 1].map((card) => (
            <div key={card} className="card flex flex-col gap-3 p-4">
              <span className="flex items-start justify-between gap-3">
                <span className="skeleton h-4 w-40 max-w-full" />
                <span className="skeleton h-5 w-9" />
              </span>
              <span className="skeleton h-4 w-32" />
              <span className="skeleton mt-1 h-3 w-44 max-w-full" />
            </div>
          ))}
        </div>
      </div>
    );
  return (
    <WorkflowsView
      agentId={agentId}
      agentName={agentName}
      workflows={workflows}
      {...(lastRuns === undefined ? {} : { lastRuns })}
    />
  );
}
