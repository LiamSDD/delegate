"use client";

import {
  Bell,
  Clock3,
  Database,
  FileText,
  type LucideIcon,
  MessageSquare,
  Play,
  Plus,
  Webhook,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import { noticeClass, primaryButton, toneClass } from "@/components/studio/agents/builder/fields";
import { EmptyState, Section } from "@/components/ui/page";
import {
  TRIGGER_LABELS,
  type TriggerConfig,
  triggerOf,
  type WorkflowDraft,
} from "@/lib/flows/graph";
import { describeSchedule } from "@/lib/flows/schedule";

import { createWorkflow, type WorkflowRunView, type WorkflowView } from "./client";

export interface LastRun {
  status: WorkflowRunView["status"];
  at: string;
}

export type LastRuns = Readonly<Record<string, LastRun | null>>;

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

export const TRIGGER_ICONS: Record<TriggerConfig["kind"], LucideIcon> = {
  manual: Play,
  schedule: Clock3,
  webhook: Webhook,
  form: FileText,
  message: MessageSquare,
  event: Bell,
  data: Database,
};

const RUN_DOT: Record<WorkflowRunView["status"], string> = {
  queued: "text-accent",
  running: "text-accent",
  waiting: "text-warning",
  succeeded: "text-success",
  failed: "text-danger",
  cancelled: "text-text-subtle",
};

const RUN_WORD: Record<WorkflowRunView["status"], string> = {
  queued: "queued",
  running: "running",
  waiting: "waiting",
  succeeded: "succeeded",
  failed: "failed",
  cancelled: "cancelled",
};

const runFormat = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
  timeZone: "UTC",
});

function useCreateWorkflow() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const create = (agentId: string, agentName: string) => {
    setBusy(true);
    setProblem(null);
    createWorkflow(agentId, starterDraft(agentId, agentName))
      .then((created) => {
        router.push(`/agents/${agentId}/workflows/${created.id}`);
      })
      .catch((error: unknown) => {
        setProblem(error instanceof Error ? error.message : "The workflow could not be created.");
        setBusy(false);
      });
  };
  return { busy, problem, create };
}

function LastRunLine({ run }: { run: LastRun | null | undefined }) {
  if (run === undefined) return null;
  if (run === null) return <span className="animate-fade-in">Never run</span>;
  return (
    <span className="flex min-w-0 animate-fade-in items-center gap-1.5">
      <span aria-hidden="true" className={`dot ${RUN_DOT[run.status]}`} />
      <span className="truncate">
        Last run <time dateTime={run.at}>{`${runFormat.format(new Date(run.at))} UTC`}</time>
        {` · ${RUN_WORD[run.status]}`}
      </span>
    </span>
  );
}

export function WorkflowList({
  workflows,
  agentNames,
  lastRuns,
}: {
  workflows: WorkflowView[];
  agentNames?: ReadonlyMap<string, string>;
  lastRuns?: LastRuns;
}) {
  if (workflows.length === 0) return null;
  return (
    <ul className="auto-grid [--auto-grid-min:17rem]">
      {workflows.map((workflow) => {
        const trigger = triggerOf(workflow.graph).trigger;
        const steps = workflow.graph.nodes.length - 1;
        const Icon = TRIGGER_ICONS[trigger.kind];
        const lastRun = lastRuns === undefined ? undefined : lastRuns[workflow.id];
        return (
          <li key={workflow.id} className="min-w-0">
            <Link
              href={`/agents/${workflow.agentId}/workflows/${workflow.id}`}
              className="card card-interactive flex h-full min-w-0 flex-col gap-3 p-4 -outline-offset-2 focus-visible:rounded-lg"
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
              <span className="flex min-w-0 items-center gap-2 text-sm text-text-muted">
                <Icon className="size-4 shrink-0 text-text-subtle" aria-hidden="true" />
                <span className="truncate">{triggerSummary(trigger)}</span>
              </span>
              <span className="mt-auto flex min-w-0 items-center gap-1.5 border-t border-border pt-3 text-xs text-text-subtle tabular">
                <span className="shrink-0">
                  {steps} {steps === 1 ? "step" : "steps"}
                </span>
                <span aria-hidden="true">·</span>
                {lastRun === undefined ? (
                  <span className="shrink-0">{`v${String(workflow.version)}`}</span>
                ) : (
                  <LastRunLine run={lastRun} />
                )}
              </span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

export function NewWorkflowMenu({ agents }: { agents: readonly { id: string; name: string }[] }) {
  const { busy, problem, create } = useCreateWorkflow();
  const [open, setOpen] = useState(false);
  const wrapper = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (event: PointerEvent) => {
      if (wrapper.current !== null && !wrapper.current.contains(event.target as Node))
        setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);
  const [only] = agents;
  if (only === undefined) return null;
  return (
    <div ref={wrapper} className="relative flex">
      <button
        type="button"
        className={primaryButton}
        disabled={busy}
        aria-expanded={agents.length > 1 ? open : undefined}
        aria-controls={agents.length > 1 ? "new-workflow-agents" : undefined}
        onClick={() => {
          if (agents.length === 1) create(only.id, only.name);
          else setOpen(!open);
        }}
      >
        <Plus aria-hidden="true" />
        {busy ? "Creating…" : "New workflow"}
      </button>
      {open && agents.length > 1 ? (
        <div
          id="new-workflow-agents"
          className="popover absolute top-full left-0 z-30 mt-2 flex max-h-72 w-64 max-w-[calc(100vw-2rem)] animate-pop-in flex-col overflow-y-auto md:right-0 md:left-auto"
        >
          <p className="px-2.5 pt-1.5 pb-1 text-xs text-text-subtle">Which agent owns it?</p>
          {agents.map((agent) => (
            <button
              key={agent.id}
              type="button"
              className="menu-item"
              disabled={busy}
              onClick={() => {
                setOpen(false);
                create(agent.id, agent.name);
              }}
            >
              <span className="truncate">{agent.name}</span>
            </button>
          ))}
        </div>
      ) : null}
      {problem === null ? null : (
        <p
          className={`${noticeClass} ${toneClass.error} absolute top-full left-0 z-20 mt-2 w-72 max-w-[calc(100vw-2rem)] animate-pop-in shadow-md md:right-0 md:left-auto`}
          role="alert"
        >
          {problem}
        </p>
      )}
    </div>
  );
}

export function WorkflowsView({
  agentId,
  agentName,
  workflows,
  lastRuns,
}: {
  agentId: string;
  agentName: string;
  workflows: WorkflowView[];
  lastRuns?: LastRuns;
}) {
  const { busy, problem, create } = useCreateWorkflow();
  const button = (className: string) => (
    <button
      type="button"
      className={className}
      disabled={busy}
      onClick={() => {
        create(agentId, agentName);
      }}
    >
      <Plus aria-hidden="true" />
      {busy ? "Creating…" : "New workflow"}
    </button>
  );
  return (
    <Section
      id="workflows-title"
      title="Workflows"
      description={`Chain ${agentName} with other agents, HTTP calls and notifications. A trigger starts each run; every step is logged with its input, output and duration.`}
      {...(workflows.length === 0 ? {} : { actions: button(primaryButton) })}
    >
      {problem === null ? null : (
        <p className={`${noticeClass} ${toneClass.error}`} role="alert">
          {problem}
        </p>
      )}
      {workflows.length === 0 ? (
        <EmptyState
          title="No workflows yet"
          description={`A new workflow starts with a manual trigger and one step that asks ${agentName}.`}
          action={button("btn btn-secondary btn-sm")}
        />
      ) : (
        <WorkflowList workflows={workflows} {...(lastRuns === undefined ? {} : { lastRuns })} />
      )}
    </Section>
  );
}
