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
      <p role="alert" className="text-sm text-danger">
        {error}
      </p>
    );
  if (workflows === null) return <p className="text-sm text-text-muted">Loading workflows…</p>;
  return <WorkflowsView agentId={agentId} agentName={agentName} workflows={workflows} />;
}
