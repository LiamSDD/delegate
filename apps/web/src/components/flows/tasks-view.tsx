"use client";

import { useCallback, useEffect, useState } from "react";

import {
  FieldError,
  ghostButton,
  inputClass,
  noticeClass,
  primaryButton,
  quietButton,
  secondaryButton,
  textareaClass,
  toneClass,
} from "@/components/studio/agents/builder/fields";
import { describeSchedule } from "@/lib/flows/schedule";
import {
  OUTPUT_FIELD_TYPES,
  TASK_LIMITS,
  type TaskInputs,
  type TaskSpec,
  TaskSpecSchema,
} from "@/lib/flows/task";

import {
  archiveTask,
  FlowRequestError,
  listTasks,
  runTaskNow,
  saveTask,
  type TaskRunView,
  type TaskView,
} from "./client";
import { defaultSchedule, SchedulePicker } from "./schedule-picker";

const POLL_MS = 3_000;

function blankSpec(): TaskSpec {
  return {
    title: "",
    instructions: "",
    inputs: { kind: "none" },
    outputDescription: "",
    outputSchema: null,
    schedule: null,
  };
}

const STATUS_TONE: Record<TaskRunView["status"], string> = {
  pending: "",
  running: "",
  done: "badge-success",
  failed: "badge-danger",
};

const STATUS_LABEL: Record<TaskRunView["status"], string> = {
  pending: "Pending",
  running: "Running",
  done: "Done",
  failed: "Failed",
};

export function StatusPill({ status }: { status: TaskRunView["status"] }) {
  return (
    <span className={`badge ${STATUS_TONE[status]}`}>
      {status === "running" || status === "pending" ? (
        <span className="size-1.5 rounded-full bg-current motion-safe:animate-pulse" aria-hidden />
      ) : null}
      {STATUS_LABEL[status]}
    </span>
  );
}

function formatDuration(ms: number | null): string {
  if (ms === null) return "—";
  if (ms < 1000) return `${String(ms)} ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)} s`;
  return `${String(Math.round(ms / 60_000))} min`;
}

function formatTime(value: string | null): string {
  if (value === null) return "—";
  return new Date(value).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

function InputsEditor({
  value,
  onChange,
}: {
  value: TaskInputs;
  onChange: (next: TaskInputs) => void;
}) {
  return (
    <fieldset className="flex min-w-0 flex-col gap-3">
      <legend className="field-label mb-2">Inputs</legend>
      <div className="flex flex-wrap gap-x-4 gap-y-2 text-sm text-text">
        {(
          [
            ["none", "None"],
            ["pairs", "Key and value pairs"],
            ["text", "Free text"],
          ] as const
        ).map(([kind, label]) => (
          <label key={kind} className="flex items-center gap-2">
            <input
              type="radio"
              className="size-4 shrink-0 accent-accent"
              name="task-inputs"
              checked={value.kind === kind}
              onChange={() => {
                if (kind === "none") onChange({ kind: "none" });
                if (kind === "pairs") onChange({ kind: "pairs", pairs: [{ key: "", value: "" }] });
                if (kind === "text") onChange({ kind: "text", text: "" });
              }}
            />
            {label}
          </label>
        ))}
      </div>
      {value.kind === "pairs" ? (
        <div className="flex flex-col gap-2">
          {value.pairs.map((pair, index) => (
            <div key={index} className="flex min-w-0 flex-col gap-2 sm:flex-row">
              <input
                aria-label={`Input ${String(index + 1)} name`}
                className={`${inputClass} sm:w-48`}
                placeholder="region"
                value={pair.key}
                onChange={(event) => {
                  const pairs = value.pairs.map((entry, at) =>
                    at === index ? { ...entry, key: event.target.value } : entry,
                  );
                  onChange({ kind: "pairs", pairs });
                }}
              />
              <input
                aria-label={`Input ${String(index + 1)} value`}
                className={inputClass}
                placeholder="EMEA"
                value={pair.value}
                onChange={(event) => {
                  const pairs = value.pairs.map((entry, at) =>
                    at === index ? { ...entry, value: event.target.value } : entry,
                  );
                  onChange({ kind: "pairs", pairs });
                }}
              />
              <button
                type="button"
                className="btn btn-ghost self-start sm:self-auto"
                disabled={value.pairs.length === 1}
                onClick={() => {
                  onChange({
                    kind: "pairs",
                    pairs: value.pairs.filter((_entry, at) => at !== index),
                  });
                }}
              >
                Remove
              </button>
            </div>
          ))}
          <button
            type="button"
            className={`${quietButton} self-start`}
            disabled={value.pairs.length >= TASK_LIMITS.inputPairs}
            onClick={() => {
              onChange({ kind: "pairs", pairs: [...value.pairs, { key: "", value: "" }] });
            }}
          >
            Add input
          </button>
        </div>
      ) : null}
      {value.kind === "text" ? (
        <textarea
          aria-label="Input text"
          className={textareaClass}
          value={value.text}
          onChange={(event) => {
            onChange({ kind: "text", text: event.target.value });
          }}
        />
      ) : null}
    </fieldset>
  );
}

function OutputSchemaEditor({
  value,
  onChange,
}: {
  value: TaskSpec["outputSchema"];
  onChange: (next: TaskSpec["outputSchema"]) => void;
}) {
  const fields = value?.fields ?? [];
  return (
    <fieldset className="flex min-w-0 flex-col gap-3">
      <legend className="field-label mb-2">Output schema (optional)</legend>
      <p className="field-hint text-pretty">
        With fields here, the agent is asked for one JSON object; replies that do not match are
        retried once, then the run is marked failed.
      </p>
      {fields.map((field, index) => (
        <div key={index} className="flex min-w-0 flex-col gap-2 sm:flex-row">
          <input
            aria-label={`Field ${String(index + 1)} name`}
            className={`${inputClass} sm:w-40`}
            placeholder="atRisk"
            value={field.name}
            onChange={(event) => {
              onChange({
                fields: fields.map((entry, at) =>
                  at === index ? { ...entry, name: event.target.value } : entry,
                ),
              });
            }}
          />
          <select
            aria-label={`Field ${String(index + 1)} type`}
            className={`${inputClass} sm:w-32`}
            value={field.type}
            onChange={(event) => {
              const type =
                OUTPUT_FIELD_TYPES.find((option) => option === event.target.value) ?? "string";
              onChange({
                fields: fields.map((entry, at) => (at === index ? { ...entry, type } : entry)),
              });
            }}
          >
            {OUTPUT_FIELD_TYPES.map((type) => (
              <option key={type} value={type}>
                {type}
              </option>
            ))}
          </select>
          <input
            aria-label={`Field ${String(index + 1)} description`}
            className={inputClass}
            placeholder="What this field holds"
            value={field.description}
            onChange={(event) => {
              onChange({
                fields: fields.map((entry, at) =>
                  at === index ? { ...entry, description: event.target.value } : entry,
                ),
              });
            }}
          />
          <button
            type="button"
            className="btn btn-ghost self-start sm:self-auto"
            onClick={() => {
              const rest = fields.filter((_entry, at) => at !== index);
              onChange(rest.length === 0 ? null : { fields: rest });
            }}
          >
            Remove
          </button>
        </div>
      ))}
      <button
        type="button"
        className={`${quietButton} self-start`}
        disabled={fields.length >= TASK_LIMITS.outputFields}
        onClick={() => {
          onChange({ fields: [...fields, { name: "", type: "string", description: "" }] });
        }}
      >
        Add field
      </button>
    </fieldset>
  );
}

function TaskForm({
  agentId,
  initial,
  taskId,
  onSaved,
  onCancel,
}: {
  agentId: string;
  initial: TaskSpec;
  taskId?: string;
  onSaved: () => void;
  onCancel: () => void;
}) {
  const [spec, setSpec] = useState<TaskSpec>(initial);
  const [errors, setErrors] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const submit = async () => {
    const checked = TaskSpecSchema.safeParse(spec);
    if (!checked.success) {
      setErrors(
        checked.error.issues.map((issue) => `${issue.path.join(".") || "task"}: ${issue.message}`),
      );
      return;
    }
    setSaving(true);
    setErrors([]);
    try {
      await saveTask(agentId, checked.data, taskId);
      onSaved();
    } catch (error) {
      setErrors(
        error instanceof FlowRequestError
          ? [error.message, ...error.issues]
          : ["The task could not be saved."],
      );
    } finally {
      setSaving(false);
    }
  };
  return (
    <form
      className="card flex min-w-0 flex-col gap-6 p-4 sm:p-6"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <label className="flex flex-col gap-1.5" htmlFor="task-title">
        <span className="field-label">Title</span>
        <input
          id="task-title"
          className={inputClass}
          value={spec.title}
          maxLength={TASK_LIMITS.titleChars}
          placeholder="Weekly churn summary"
          onChange={(event) => {
            setSpec({ ...spec, title: event.target.value });
          }}
        />
      </label>
      <label className="flex flex-col gap-1.5" htmlFor="task-instructions">
        <span className="field-label">Instructions</span>
        <textarea
          id="task-instructions"
          className={textareaClass}
          value={spec.instructions}
          maxLength={TASK_LIMITS.instructionsChars}
          placeholder="List the accounts that look likely to churn this week and why."
          onChange={(event) => {
            setSpec({ ...spec, instructions: event.target.value });
          }}
        />
      </label>
      <InputsEditor
        value={spec.inputs}
        onChange={(inputs) => {
          setSpec({ ...spec, inputs });
        }}
      />
      <label className="flex flex-col gap-1.5" htmlFor="task-output">
        <span className="field-label">Expected output</span>
        <textarea
          id="task-output"
          className={`${textareaClass} min-h-16`}
          value={spec.outputDescription}
          maxLength={TASK_LIMITS.outputDescriptionChars}
          placeholder="Three bullet points for the sales lead."
          onChange={(event) => {
            setSpec({ ...spec, outputDescription: event.target.value });
          }}
        />
      </label>
      <OutputSchemaEditor
        value={spec.outputSchema}
        onChange={(outputSchema) => {
          setSpec({ ...spec, outputSchema });
        }}
      />
      <fieldset className="flex min-w-0 flex-col gap-3">
        <legend className="field-label mb-2">When it runs</legend>
        <div className="flex flex-wrap gap-x-4 gap-y-2 text-sm text-text">
          <label className="flex items-center gap-2">
            <input
              type="radio"
              className="size-4 shrink-0 accent-accent"
              name="task-when"
              checked={spec.schedule === null}
              onChange={() => {
                setSpec({ ...spec, schedule: null });
              }}
            />
            One-off, when you press Run
          </label>
          <label className="flex items-center gap-2">
            <input
              type="radio"
              className="size-4 shrink-0 accent-accent"
              name="task-when"
              checked={spec.schedule !== null}
              onChange={() => {
                setSpec({ ...spec, schedule: spec.schedule ?? defaultSchedule() });
              }}
            />
            On a schedule
          </label>
        </div>
        {spec.schedule === null ? null : (
          <SchedulePicker
            id="task-schedule"
            value={spec.schedule}
            onChange={(schedule) => {
              setSpec({ ...spec, schedule });
            }}
          />
        )}
      </fieldset>
      {errors.length === 0 ? null : (
        <ul className={`${noticeClass} flex flex-col gap-1 ${toneClass.error}`} role="alert">
          {errors.map((error) => (
            <li key={error}>{error}</li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap gap-2 border-t border-border pt-4">
        <button type="submit" className={primaryButton} disabled={saving}>
          {saving ? "Saving…" : taskId === undefined ? "Add task" : "Save task"}
        </button>
        <button type="button" className={secondaryButton} onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}

function RunRow({ run }: { run: TaskRunView }) {
  return (
    <li className="flex min-w-0 flex-col gap-2 py-3">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-text-muted">
        <StatusPill status={run.status} />
        <span className="tabular">{formatTime(run.startedAt ?? run.createdAt)}</span>
        <span>
          {run.origin === "manual"
            ? "Run by hand"
            : run.origin === "schedule"
              ? "Scheduled"
              : "From a workflow"}
        </span>
        <span className="tabular">{formatDuration(run.durationMs)}</span>
        {run.model === null ? null : <span className="break-all">{run.model}</span>}
        {run.runUrl === null ? null : (
          <a className="link font-medium hover:underline" href={run.runUrl}>
            Open run
          </a>
        )}
      </div>
      {run.error === null ? null : <p className="text-sm break-words text-danger">{run.error}</p>}
      {run.output === null ? null : (
        <div className="flex min-w-0 flex-col gap-2">
          <p className="text-sm whitespace-pre-wrap break-words text-text">{run.output.text}</p>
          {run.output.data === null ? null : (
            <pre className="max-h-64 overflow-auto rounded-md bg-surface-2 p-3 text-xs text-text">
              {JSON.stringify(run.output.data, null, 2)}
            </pre>
          )}
        </div>
      )}
    </li>
  );
}

function TaskCard({
  agentId,
  task,
  onChanged,
}: {
  agentId: string;
  task: TaskView;
  onChanged: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [open, setOpen] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const latest = task.runs[0];
  if (editing)
    return (
      <TaskForm
        agentId={agentId}
        initial={task.spec}
        taskId={task.id}
        onSaved={() => {
          setEditing(false);
          onChanged();
        }}
        onCancel={() => {
          setEditing(false);
        }}
      />
    );
  return (
    <article className="card flex min-w-0 flex-col gap-3 p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-0.5">
          <h3 className="text-sm font-medium break-words text-text">{task.spec.title}</h3>
          <p className="text-xs text-text-subtle tabular">
            {task.spec.schedule === null ? "One-off" : describeSchedule(task.spec.schedule)}
            {task.nextRunAt === null ? "" : ` · next ${formatTime(task.nextRunAt)}`}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {latest === undefined ? (
            <span className="badge">Not run yet</span>
          ) : (
            <StatusPill status={latest.status} />
          )}
          <button
            type="button"
            className={quietButton}
            disabled={busy}
            onClick={() => {
              setBusy(true);
              setProblem(null);
              runTaskNow(agentId, task.id)
                .then(() => {
                  setOpen(true);
                  onChanged();
                })
                .catch((error: unknown) => {
                  setProblem(error instanceof Error ? error.message : "The task could not start.");
                })
                .finally(() => {
                  setBusy(false);
                });
            }}
          >
            Run now
          </button>
          <button
            type="button"
            className={ghostButton}
            onClick={() => {
              setEditing(true);
            }}
          >
            Edit
          </button>
          <button
            type="button"
            className={ghostButton}
            onClick={() => {
              if (
                !window.confirm(
                  `Archive "${task.spec.title}"? Its history stays with the agent's runs.`,
                )
              )
                return;
              archiveTask(agentId, task.id)
                .then(onChanged)
                .catch((error: unknown) => {
                  setProblem(
                    error instanceof Error ? error.message : "The task could not be archived.",
                  );
                });
            }}
          >
            Archive
          </button>
        </div>
      </div>
      <p className="line-clamp-2 max-w-2xl text-sm text-pretty break-words text-text-muted">
        {task.spec.instructions}
      </p>
      {problem === null ? null : <FieldError id={`task-${task.id}-problem`} message={problem} />}
      {task.runs.length === 0 ? null : (
        <div className="flex flex-col gap-2">
          <button
            type="button"
            className={`${ghostButton} -ml-2 self-start`}
            aria-expanded={open}
            onClick={() => {
              setOpen(!open);
            }}
          >
            {open ? "Hide results" : `Results (${String(task.runs.length)})`}
          </button>
          {open ? (
            <ul className="flex flex-col divide-y divide-border rounded-md border border-border px-3">
              {task.runs.map((run) => (
                <RunRow key={run.id} run={run} />
              ))}
            </ul>
          ) : null}
        </div>
      )}
    </article>
  );
}

export function TasksView({ agentId, agentName }: { agentId: string; agentName: string }) {
  const [tasks, setTasks] = useState<TaskView[] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const refresh = useCallback(() => {
    listTasks(agentId)
      .then((next) => {
        setTasks(next);
        setProblem(null);
      })
      .catch((error: unknown) => {
        setProblem(error instanceof Error ? error.message : "Tasks could not be loaded.");
      });
  }, [agentId]);
  useEffect(() => {
    refresh();
  }, [refresh]);
  const active = tasks?.some((task) =>
    task.runs.some((run) => run.status === "running" || run.status === "pending"),
  );
  useEffect(() => {
    if (active !== true) return;
    const timer = setInterval(refresh, POLL_MS);
    return () => {
      clearInterval(timer);
    };
  }, [active, refresh]);
  return (
    <section aria-labelledby="tasks-title" className="flex min-w-0 flex-col gap-4">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex max-w-2xl flex-col gap-1">
          <h2 id="tasks-title" className="font-serif text-xl tracking-heading text-text">
            Tasks
          </h2>
          <p className="text-sm text-pretty text-text-muted">
            Work you hand to {agentName}. Each run is a full agent run you can open, with its
            output, model and duration kept here.
          </p>
        </div>
        {adding ? null : (
          <button
            type="button"
            className={primaryButton}
            onClick={() => {
              setAdding(true);
            }}
          >
            New task
          </button>
        )}
      </div>
      {adding ? (
        <TaskForm
          agentId={agentId}
          initial={blankSpec()}
          onSaved={() => {
            setAdding(false);
            refresh();
          }}
          onCancel={() => {
            setAdding(false);
          }}
        />
      ) : null}
      {problem === null ? null : (
        <p className={`${noticeClass} ${toneClass.error}`} role="alert">
          {problem}
        </p>
      )}
      {tasks === null && problem === null ? (
        <div className="flex flex-col gap-3" aria-live="polite" aria-busy="true">
          <span className="sr-only">Loading tasks…</span>
          {[0, 1].map((row) => (
            <div key={row} aria-hidden="true" className="card flex flex-col gap-2 p-4">
              <span className="skeleton h-4 w-48 max-w-full" />
              <span className="skeleton h-3 w-32" />
              <span className="skeleton h-3 w-full max-w-xl" />
            </div>
          ))}
        </div>
      ) : null}
      {tasks?.length === 0 && !adding ? (
        <p className="rounded-lg border border-dashed border-border p-4 text-sm text-text-muted">
          No tasks yet. Add one to give this agent real work.
        </p>
      ) : null}
      <div className="flex flex-col gap-3">
        {tasks?.map((task) => (
          <TaskCard key={task.id} agentId={agentId} task={task} onChanged={refresh} />
        ))}
      </div>
    </section>
  );
}
