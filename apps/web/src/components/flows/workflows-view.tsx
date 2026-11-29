"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { primaryButton, toneClass } from "@/components/studio/agents/builder/fields";
import {
  TRIGGER_LABELS,
  type TriggerConfig,
  triggerOf,
  type WorkflowDraft,
} from "@/lib/flows/graph";
import { describeSchedule } from "@/lib/flows/schedule";

import { createWorkflow, type WorkflowView } from "./client";

function starterDraft(agentId: string, agentName: string): WorkflowDraft {
  return {
    name: `${agentName} workflow`.slice(0, 80),
    enabled: true,
    graph: {
      nodes: [
        {
          id: "start",
          kind: "trigger",
          label: "Manual run",
          position: { x: 0, y: 80 },
          trigger: { kind: "manual" },
        },
        {
          id: "ask",
          kind: "step",
          label: `Ask ${agentName}`.slice(0, 80),
          position: { x: 300, y: 80 },
          retries: 0,
          step: { kind: "agent", agentId, message: "{{trigger.body}}" },
        },
      ],
      edges: [{ id: "e_start_next_ask", source: "start", target: "ask", port: "next" }],
    },
  };
}

function triggerSummary(trigger: TriggerConfig): string {
  if (trigger.kind === "schedule") return describeSchedule(trigger.schedule);
  return TRIGGER_LABELS[trigger.kind];
}

export function WorkflowList({
  workflows,
  agentNames,
}: {
  workflows: WorkflowView[];
  agentNames?: ReadonlyMap<string, string>;
}) {
  if (workflows.length === 0) return null;
  return (
    <ul className="flex flex-col">
      {workflows.map((workflow) => {
        const trigger = triggerOf(workflow.graph).trigger;
        const steps = workflow.graph.nodes.length - 1;
        return (
          <li key={workflow.id} className="border-t border-border first:border-t-0">
            <Link
              href={`/agents/${workflow.agentId}/workflows/${workflow.id}`}
              className="flex min-w-0 flex-col gap-1 py-4 hover:bg-surface-2/60 sm:flex-row sm:items-center sm:gap-4 sm:px-2"
            >
              <span className="min-w-0 flex-1 truncate text-sm font-medium text-text">
                {workflow.name}
              </span>
              {agentNames === undefined ? null : (
                <span className="text-xs text-text-muted">
                  {agentNames.get(workflow.agentId) ?? "Agent"}
                </span>
              )}
              <span className="text-xs text-text-muted">{triggerSummary(trigger)}</span>
              <span className="text-xs text-text-subtle">
                {steps} {steps === 1 ? "step" : "steps"}
              </span>
              <span className={`text-xs ${workflow.enabled ? "text-success" : "text-text-subtle"}`}>
                {workflow.enabled ? "On" : "Off"}
              </span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

export function WorkflowsView({
  agentId,
  agentName,
  workflows,
}: {
  agentId: string;
  agentName: string;
  workflows: WorkflowView[];
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  return (
    <section aria-labelledby="workflows-title" className="flex min-w-0 flex-col gap-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex max-w-2xl flex-col gap-2">
          <h2 id="workflows-title" className="text-lg font-medium text-text">
            Workflows
          </h2>
          <p className="text-sm text-pretty text-text-muted">
            Chain {agentName} with other agents, HTTP calls and notifications. A trigger starts each
            run; every step is logged with its input, output and duration.
          </p>
        </div>
        <button
          type="button"
          className={primaryButton}
          disabled={busy}
          onClick={() => {
            setBusy(true);
            setProblem(null);
            createWorkflow(agentId, starterDraft(agentId, agentName))
              .then((created) => {
                router.push(`/agents/${agentId}/workflows/${created.id}`);
              })
              .catch((error: unknown) => {
                setProblem(
                  error instanceof Error ? error.message : "The workflow could not be created.",
                );
                setBusy(false);
              });
          }}
        >
          {busy ? "Creating…" : "New workflow"}
        </button>
      </div>
      {problem === null ? null : (
        <p className={`rounded-md border p-3 text-sm ${toneClass.error}`} role="alert">
          {problem}
        </p>
      )}
      {workflows.length === 0 ? (
        <p className="text-sm text-text-muted">No workflows yet.</p>
      ) : (
        <WorkflowList workflows={workflows} />
      )}
    </section>
  );
}
