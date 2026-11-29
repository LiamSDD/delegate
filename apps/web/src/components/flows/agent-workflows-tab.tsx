"use client";

import { useEffect, useState } from "react";

import { listAgentWorkflows, type WorkflowView } from "./client";
import { WorkflowsView } from "./workflows-view";

export function AgentWorkflowsTab({ agentId, agentName }: { agentId: string; agentName: string }) {
  const [workflows, setWorkflows] = useState<WorkflowView[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    listAgentWorkflows(agentId).then(
      (list) => {
        if (live) setWorkflows(list);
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
        <span aria-hidden="true" className="skeleton h-28 w-full" />
      </div>
    );
  return <WorkflowsView agentId={agentId} agentName={agentName} workflows={workflows} />;
}
