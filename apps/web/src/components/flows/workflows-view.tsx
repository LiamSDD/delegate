"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { noticeClass, primaryButton, toneClass } from "@/components/studio/agents/builder/fields";
import { EmptyState, Section } from "@/components/ui/page";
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
    <ul className="auto-grid [--auto-grid-min:16rem]">
      {workflows.map((workflow) => {
        const trigger = triggerOf(workflow.graph).trigger;
        const steps = workflow.graph.nodes.length - 1;
        return (
          <li key={workflow.id} className="min-w-0">
            <Link
              href={`/agents/${workflow.agentId}/workflows/${workflow.id}`}
              className="card card-interactive flex h-full min-w-0 flex-col gap-3 p-4"
            >
              <span className="flex min-w-0 items-start justify-between gap-3">
                <span className="flex min-w-0 flex-col gap-0.5">
                  <span className="title-card truncate">{workflow.name}</span>
                  {agentNames === undefined ? null : (
                    <span className="truncate text-xs text-text-subtle">
                      {agentNames.get(workflow.agentId) ?? "Agent"}
                    </span>
                  )}
                </span>
                <span className={workflow.enabled ? "badge badge-success" : "badge"}>
                  {workflow.enabled ? "On" : "Off"}
                </span>
              </span>
              <span className="mt-auto flex min-w-0 flex-wrap items-center gap-1.5">
                <span className="badge max-w-full">
                  <span className="truncate">{triggerSummary(trigger)}</span>
                </span>
                <span className="badge">
                  {steps} {steps === 1 ? "step" : "steps"}
                </span>
                <span className="ml-auto text-xs text-text-subtle tabular">
                  {`v${String(workflow.version)}`}
                </span>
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
    <Section
      id="workflows-title"
      title="Workflows"
      description={`Chain ${agentName} with other agents, HTTP calls and notifications. A trigger starts each run; every step is logged with its input, output and duration.`}
      actions={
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
      }
    >
      {problem === null ? null : (
        <p className={`${noticeClass} ${toneClass.error}`} role="alert">
          {problem}
        </p>
      )}
      {workflows.length === 0 ? (
        <EmptyState
          title="No workflows yet"
          description="Start one with New workflow: it begins with a manual trigger and a step that asks this agent."
        />
      ) : (
        <WorkflowList workflows={workflows} />
      )}
    </Section>
  );
}
