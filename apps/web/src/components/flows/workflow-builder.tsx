"use client";

import { Play, Plus } from "lucide-react";
import { useMemo, useState } from "react";

import {
  inputClass,
  noticeClass,
  primaryButton,
  quietButton,
  secondaryButton,
  textareaClass,
  toneClass,
} from "@/components/studio/agents/builder/fields";
import {
  FLOW_LIMITS,
  type FlowGraph,
  type FlowNode,
  type SecretInput,
  STEP_LABELS,
  type StepConfig,
  triggerOf,
  WorkflowDraftSchema,
} from "@/lib/flows/graph";

import {
  FlowRequestError,
  rotateEntry,
  runWorkflow,
  saveWorkflow,
  type WorkflowView,
} from "./client";
import {
  defaultStep,
  NodePanel,
  nodeIssues,
  type PanelCapabilities,
  type PickerOption,
} from "./node-panel";
import { WorkflowCanvas } from "./workflow-canvas";
import { WorkflowRuns } from "./workflow-runs";

const PALETTE: StepConfig["kind"][] = [
  "agent",
  "task",
  "http",
  "notify",
  "condition",
  "loop",
  "transform",
  "wait",
];

function freshId(graph: FlowGraph, kind: string): string {
  for (let index = 1; ; index += 1) {
    const id = `${kind}_${String(index)}`;
    if (!graph.nodes.some((node) => node.id === id)) return id;
  }
}

function cleanSecrets(secrets: SecretInput): SecretInput {
  const result: SecretInput = {};
  for (const [nodeId, entry] of Object.entries(secrets)) {
    const next: SecretInput[string] = {};
    if (entry.url !== undefined && entry.url.trim() !== "") next.url = entry.url.trim();
    const headers = Object.fromEntries(
      Object.entries(entry.headers ?? {}).filter(([, value]) => value !== ""),
    );
    if (Object.keys(headers).length > 0) next.headers = headers;
    if (Object.keys(next).length > 0) result[nodeId] = next;
  }
  return result;
}

function EntryAddress({ workflow }: { workflow: WorkflowView }) {
  const trigger = triggerOf(workflow.graph).trigger;
  const [url, setUrl] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (trigger.kind !== "webhook" && trigger.kind !== "form") return null;
  const savedKind = workflow.triggerKind;
  const what = trigger.kind === "form" ? "form link" : "webhook address";
  return (
    <section aria-labelledby="entry-title" className="card flex min-w-0 flex-col gap-3 p-5">
      <div className="flex flex-col gap-1">
        <h2 id="entry-title" className="title-section">
          {trigger.kind === "form" ? "Public form" : "Signed webhook"}
        </h2>
        {savedKind !== trigger.kind ? (
          <p className="field-hint">Save the workflow first, then create its {what}.</p>
        ) : null}
      </div>
      {savedKind !== trigger.kind ? null : (
        <>
          <p className="field-hint text-pretty">
            The address carries a secret token that is shown once. Creating a new one turns the old
            one off.
            {workflow.entry.tokenPrefix === null
              ? ""
              : ` Current token starts ${workflow.entry.tokenPrefix}.`}
          </p>
          {url === null ? null : (
            <div className="flex min-w-0 flex-col gap-2">
              <input
                aria-label={`New ${what}`}
                readOnly
                className={`${inputClass} font-mono text-xs`}
                value={url}
              />
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  className={quietButton}
                  onClick={() => {
                    void navigator.clipboard.writeText(url);
                  }}
                >
                  Copy
                </button>
                {trigger.kind === "form" ? (
                  <a className={quietButton} href={url} target="_blank" rel="noreferrer">
                    Open form
                  </a>
                ) : null}
              </div>
            </div>
          )}
          {problem === null ? null : (
            <p className={`${noticeClass} ${toneClass.error}`}>{problem}</p>
          )}
          <button
            type="button"
            className={`${quietButton} self-start`}
            disabled={busy}
            onClick={() => {
              setBusy(true);
              rotateEntry(workflow.id)
                .then((result) => {
                  setUrl(result.url);
                  setProblem(null);
                })
                .catch((error: unknown) => {
                  setProblem(
                    error instanceof Error ? error.message : "The address could not be created.",
                  );
                })
                .finally(() => {
                  setBusy(false);
                });
            }}
          >
            {workflow.entry.enabled ? `Create a new ${what}` : `Create the ${what}`}
          </button>
        </>
      )}
    </section>
  );
}

export function WorkflowBuilder({
  initial,
  agents,
  tasks,
  capabilities,
}: {
  initial: WorkflowView;
  agents: PickerOption[];
  tasks: PickerOption[];
  capabilities: PanelCapabilities;
}) {
  const [saved, setSaved] = useState<WorkflowView>(initial);
  const [name, setName] = useState(initial.name);
  const [enabled, setEnabled] = useState(initial.enabled);
  const [graph, setGraph] = useState<FlowGraph>(initial.graph);
  const [secrets, setSecrets] = useState<SecretInput>({});
  const [selectedId, setSelectedId] = useState<string | null>(triggerOf(initial.graph).id);
  const [issues, setIssues] = useState<string[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [runInput, setRunInput] = useState("{}");
  const [runKey, setRunKey] = useState(0);

  const selected = graph.nodes.find((node) => node.id === selectedId) ?? null;
  const problemIds = useMemo(
    () => new Set(graph.nodes.filter((node) => nodeIssues(node).length > 0).map((node) => node.id)),
    [graph.nodes],
  );
  const dirty =
    JSON.stringify({ name, enabled, graph }) !==
      JSON.stringify({ name: saved.name, enabled: saved.enabled, graph: saved.graph }) ||
    Object.keys(cleanSecrets(secrets)).length > 0;

  const addStep = (kind: StepConfig["kind"]) => {
    if (graph.nodes.length >= FLOW_LIMITS.nodes) return;
    const id = freshId(graph, kind);
    const anchor = graph.nodes.find((node) => node.id === selectedId) ?? graph.nodes.at(-1);
    const node: FlowNode = {
      id,
      kind: "step",
      label: STEP_LABELS[kind],
      position: { x: (anchor?.position.x ?? 0) + 280, y: anchor?.position.y ?? 0 },
      retries: kind === "http" || kind === "notify" ? 2 : 0,
      step: defaultStep(kind, agents, tasks),
    };
    const edges =
      anchor === undefined || (anchor.kind === "step" && anchor.step.kind === "condition")
        ? graph.edges
        : [
            ...graph.edges,
            {
              id: `e_${anchor.id}_next_${id}`,
              source: anchor.id,
              target: id,
              port: "next" as const,
            },
          ];
    setGraph({ nodes: [...graph.nodes, node], edges });
    setSelectedId(id);
  };

  const save = async () => {
    const draft = WorkflowDraftSchema.safeParse({ name, enabled, graph });
    if (!draft.success) {
      setIssues(draft.error.issues.map((issue) => issue.message));
      return;
    }
    setSaving(true);
    setIssues([]);
    setNotice(null);
    try {
      const next = await saveWorkflow(saved.id, draft.data, cleanSecrets(secrets), saved.version);
      setSaved(next);
      setGraph(next.graph);
      setSecrets({});
      setNotice("Saved.");
    } catch (error) {
      setIssues(
        error instanceof FlowRequestError
          ? [error.message, ...error.issues]
          : ["The workflow could not be saved."],
      );
    } finally {
      setSaving(false);
    }
  };

  const run = async () => {
    let input: unknown;
    try {
      input = JSON.parse(runInput === "" ? "{}" : runInput);
    } catch {
      setIssues(["The run input is not valid JSON."]);
      return;
    }
    if (typeof input !== "object" || input === null || Array.isArray(input)) {
      setIssues(["The run input must be a JSON object."]);
      return;
    }
    try {
      await runWorkflow(saved.id, input as Record<string, unknown>);
      setNotice("Run started; follow it in the run log below.");
      setIssues([]);
      setRunKey(runKey + 1);
    } catch (error) {
      setIssues([error instanceof Error ? error.message : "The run could not start."]);
    }
  };

  return (
    <div className="@container flex min-w-0 flex-col gap-6">
      <div className="flex min-w-0 flex-col gap-3">
        <div className="card flex min-w-0 flex-col gap-3 p-2.5 @3xl:flex-row @3xl:items-center">
          <label htmlFor="workflow-name" className="relative flex min-w-0 flex-1 items-center">
            <span className="sr-only">Name</span>
            <input
              id="workflow-name"
              className={`${inputClass} border-transparent bg-transparent font-medium shadow-none hover:border-border`}
              value={name}
              maxLength={FLOW_LIMITS.nameChars}
              onChange={(event) => {
                setName(event.target.value);
              }}
            />
          </label>
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <span
              className="flex items-center gap-1.5 px-1 text-xs whitespace-nowrap text-text-subtle"
              aria-live="polite"
            >
              <span
                aria-hidden="true"
                className={`dot ${dirty ? "text-warning" : "text-success"}`}
              />
              {saving ? "Saving…" : dirty ? "Unsaved changes" : `Saved · v${String(saved.version)}`}
            </span>
            <label className="relative flex h-9 cursor-pointer items-center gap-2.5 rounded-md border border-border bg-surface px-3 text-sm whitespace-nowrap text-text shadow-xs transition-colors hover:border-border-strong">
              <input
                type="checkbox"
                className="peer sr-only"
                checked={enabled}
                onChange={(event) => {
                  setEnabled(event.target.checked);
                }}
              />
              <span
                aria-hidden="true"
                className="relative h-4.5 w-8 shrink-0 rounded-full bg-surface-3 ring-1 ring-border-strong ring-inset transition-colors peer-checked:bg-success peer-checked:ring-success peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-focus after:absolute after:top-0.5 after:left-0.5 after:size-3.5 after:rounded-full after:bg-surface after:shadow-xs after:transition-transform peer-checked:after:translate-x-3.5"
              />
              <span>
                On<span className="sr-only"> (triggers start runs)</span>
              </span>
            </label>
            <span aria-hidden="true" className="mx-1 hidden h-5 w-px bg-border @3xl:block" />
            <button
              type="button"
              className={secondaryButton}
              disabled={dirty}
              onClick={() => void run()}
            >
              <Play aria-hidden="true" />
              {dirty ? "Save before running" : "Run"}
            </button>
            <button
              type="button"
              className={primaryButton}
              disabled={saving || !dirty}
              onClick={() => void save()}
            >
              {saving ? "Saving…" : dirty ? "Save" : "Saved"}
            </button>
          </div>
        </div>

        {issues.length === 0 ? null : (
          <ul
            className={`${noticeClass} flex animate-fade-in flex-col gap-1 ${toneClass.error}`}
            role="alert"
          >
            {issues.map((issue) => (
              <li key={issue}>{issue}</li>
            ))}
          </ul>
        )}
        {notice === null ? null : (
          <p className="animate-fade-in text-sm text-text-muted" aria-live="polite">
            {notice}
          </p>
        )}
      </div>

      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4 @5xl:h-[min(72dvh,46rem)] @5xl:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="card flex h-[min(64dvh,30rem)] min-h-0 min-w-0 flex-col overflow-hidden @3xl:h-[min(70dvh,40rem)] @5xl:h-full">
          <div className="flex min-w-0 items-center gap-2 overflow-x-auto border-b border-border px-3 py-2 [scrollbar-width:none]">
            <span className="shrink-0 pr-1 text-xs text-text-subtle">Add step</span>
            {PALETTE.map((kind) => (
              <button
                key={kind}
                type="button"
                className="chip shrink-0"
                title="Adds the step after the selected one"
                onClick={() => {
                  addStep(kind);
                }}
              >
                <Plus className="size-3.5 shrink-0 text-text-subtle" aria-hidden="true" />
                {STEP_LABELS[kind]}
              </button>
            ))}
          </div>
          <div className="relative min-h-0 flex-1">
            <WorkflowCanvas
              graph={graph}
              selectedId={selectedId}
              problemIds={problemIds}
              onSelect={setSelectedId}
              onChange={setGraph}
            />
          </div>
        </div>
        {selected === null ? (
          <div className="card-muted flex min-h-0 flex-col gap-3 p-4 text-sm text-pretty text-text-muted @5xl:h-full">
            <p className="title-card">Select a node to edit it</p>
            <ul className="flex list-disc flex-col gap-1.5 pl-4 marker:text-text-subtle">
              <li>Drag from a node&apos;s right handle to another node to connect them.</li>
              <li>The red handle underneath is the on-error path.</li>
              <li>Select a connection and press Delete to remove it.</li>
            </ul>
          </div>
        ) : (
          <NodePanel
            key={selected.id}
            node={selected}
            graph={graph}
            agents={agents}
            tasks={tasks}
            capabilities={capabilities}
            hints={saved.secretHints}
            secrets={secrets}
            onChange={(node) => {
              setGraph({
                ...graph,
                nodes: graph.nodes.map((entry) => (entry.id === node.id ? node : entry)),
              });
            }}
            onSecrets={(nodeId, next) => {
              setSecrets({ ...secrets, [nodeId]: next });
            }}
            onDelete={() => {
              setGraph({
                nodes: graph.nodes.filter((node) => node.id !== selected.id),
                edges: graph.edges.filter(
                  (edge) => edge.source !== selected.id && edge.target !== selected.id,
                ),
              });
              setSelectedId(null);
            }}
          />
        )}
      </div>

      <div className="grid min-w-0 grid-cols-1 items-start gap-4 @4xl:grid-cols-2">
        <section aria-labelledby="manual-title" className="card flex min-w-0 flex-col gap-3 p-5">
          <div className="flex flex-col gap-1">
            <h2 id="manual-title" className="title-section">
              Run input
            </h2>
            <p className="field-hint">
              Run uses the saved version, even when it is off. The JSON below becomes{" "}
              <code className="rounded-xs bg-surface-2 px-1 py-0.5 text-xs">
                {"{{trigger.body}}"}
              </code>
              .
            </p>
          </div>
          <textarea
            aria-label="Run input"
            className={`${textareaClass} min-h-16 font-mono text-xs`}
            value={runInput}
            onChange={(event) => {
              setRunInput(event.target.value);
            }}
          />
        </section>
        <EntryAddress key={`${saved.id}-${String(saved.version)}`} workflow={saved} />
      </div>

      <WorkflowRuns workflowId={saved.id} graph={saved.graph} refreshKey={runKey} />
    </div>
  );
}
