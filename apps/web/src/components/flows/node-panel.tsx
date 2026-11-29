"use client";

import { X } from "lucide-react";
import type { ReactNode } from "react";

import {
  FieldError,
  inputClass,
  quietButton,
  textareaClass,
  toneClass,
} from "@/components/studio/agents/builder/fields";
import { expressionProblem } from "@/lib/flows/expression";
import {
  FLOW_LIMITS,
  type FlowGraph,
  type FlowNode,
  type FormField,
  type LoopBody,
  type SecretHints,
  type SecretInput,
  type StepConfig,
  STEP_LABELS,
  StepNodeSchema,
  type TriggerConfig,
  TRIGGER_LABELS,
  TriggerNodeSchema,
  WEBHOOK_VERIFY_LABELS,
  WEBHOOK_VERIFY_SCHEMES,
} from "@/lib/flows/graph";

import { defaultSchedule, SchedulePicker } from "./schedule-picker";

export interface PickerOption {
  id: string;
  label: string;
}

export interface PanelCapabilities {
  email: boolean;
  data: boolean;
}

const WIRED_SOURCES = [
  ["chat", "Chat in Delegate"],
  ["api", "API and MCP"],
  ["webhook", "The agent's webhook"],
] as const;

function Field({
  label,
  htmlFor,
  children,
  hint,
}: {
  label: string;
  htmlFor: string;
  children: ReactNode;
  hint?: string;
}) {
  return (
    <label htmlFor={htmlFor} className="flex min-w-0 flex-col gap-1.5">
      <span className="field-label">{label}</span>
      {children}
      {hint === undefined ? null : <span className="field-hint text-pretty">{hint}</span>}
    </label>
  );
}

function Select({
  id,
  value,
  options,
  onChange,
}: {
  id: string;
  value: string;
  options: readonly (readonly [string, string])[];
  onChange: (value: string) => void;
}) {
  return (
    <select
      id={id}
      className={inputClass}
      value={value}
      onChange={(event) => {
        onChange(event.target.value);
      }}
    >
      {options.map(([option, label]) => (
        <option key={option} value={option}>
          {label}
        </option>
      ))}
    </select>
  );
}

export function defaultTrigger(kind: TriggerConfig["kind"]): TriggerConfig {
  switch (kind) {
    case "manual":
      return { kind: "manual" };
    case "schedule":
      return { kind: "schedule", schedule: defaultSchedule() };
    case "webhook":
      return { kind: "webhook" };
    case "form":
      return {
        kind: "form",
        title: "Contact us",
        intro: "",
        fields: [
          { name: "name", label: "Name", type: "text", required: true },
          { name: "email", label: "Email", type: "email", required: true },
          { name: "message", label: "Message", type: "textarea", required: false },
        ],
      };
    case "message":
      return { kind: "message", sources: ["chat", "api"] };
    case "event":
      return {
        kind: "event",
        event: "agent.run.finished",
        agentId: null,
        taskId: null,
        status: "any",
      };
    case "data":
      return { kind: "data", projectId: "", table: "", ops: ["insert"] };
  }
}

export function defaultStep(
  kind: StepConfig["kind"],
  agents: readonly PickerOption[],
  tasks: readonly PickerOption[],
): StepConfig {
  switch (kind) {
    case "agent":
      return { kind: "agent", agentId: agents[0]?.id ?? "", message: "{{trigger.body}}" };
    case "task":
      return { kind: "task", taskId: tasks[0]?.id ?? "" };
    case "http":
      return {
        kind: "http",
        method: "POST",
        url: "https://",
        headers: [],
        secretHeaders: [],
        body: "{}",
        capture: "json",
      };
    case "notify":
      return {
        kind: "notify",
        channel: "slack",
        text: "Workflow update: {{trigger.body}}",
        to: null,
      };
    case "condition":
      return { kind: "condition", expression: "exists(trigger.body)" };
    case "loop":
      return {
        kind: "loop",
        items: "{{trigger.body.items}}",
        max: 10,
        body: { kind: "transform", fields: [{ name: "item", value: "{{loop.item}}" }] },
      };
    case "transform":
      return { kind: "transform", fields: [{ name: "value", value: "{{trigger.body}}" }] };
    case "wait":
      return { kind: "wait", seconds: 60 };
    case "data":
      return { kind: "data", projectId: "", table: "", action: "query", payload: "{}" };
  }
}

function FormFieldsEditor({
  fields,
  onChange,
}: {
  fields: FormField[];
  onChange: (fields: FormField[]) => void;
}) {
  return (
    <div className="flex flex-col gap-2">
      {fields.map((field, index) => (
        <div
          key={index}
          className="flex min-w-0 flex-col gap-2 rounded-lg border border-border bg-surface-2/40 p-3"
        >
          <div className="flex min-w-0 gap-2">
            <input
              aria-label="Field label"
              className={inputClass}
              value={field.label}
              onChange={(event) => {
                onChange(
                  fields.map((entry, at) =>
                    at === index ? { ...entry, label: event.target.value } : entry,
                  ),
                );
              }}
            />
            <input
              aria-label="Field name"
              className={`${inputClass} w-28 shrink-0 font-mono text-xs`}
              value={field.name}
              onChange={(event) => {
                onChange(
                  fields.map((entry, at) =>
                    at === index ? { ...entry, name: event.target.value } : entry,
                  ),
                );
              }}
            />
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <select
              aria-label="Field type"
              className={`${inputClass} w-32`}
              value={field.type}
              onChange={(event) => {
                const type =
                  (["text", "email", "textarea", "number"] as const).find(
                    (option) => option === event.target.value,
                  ) ?? "text";
                onChange(fields.map((entry, at) => (at === index ? { ...entry, type } : entry)));
              }}
            >
              <option value="text">Short text</option>
              <option value="email">Email</option>
              <option value="textarea">Long text</option>
              <option value="number">Number</option>
            </select>
            <label className="flex items-center gap-2 text-sm text-text">
              <input
                type="checkbox"
                className="size-4 shrink-0 accent-accent"
                checked={field.required}
                onChange={(event) => {
                  onChange(
                    fields.map((entry, at) =>
                      at === index ? { ...entry, required: event.target.checked } : entry,
                    ),
                  );
                }}
              />
              Required
            </label>
            <button
              type="button"
              className="btn btn-ghost btn-sm ml-auto"
              disabled={fields.length === 1}
              onClick={() => {
                onChange(fields.filter((_entry, at) => at !== index));
              }}
            >
              Remove
            </button>
          </div>
        </div>
      ))}
      <button
        type="button"
        className={`${quietButton} self-start`}
        disabled={fields.length >= FLOW_LIMITS.formFields}
        onClick={() => {
          onChange([
            ...fields,
            {
              name: `field_${String(fields.length + 1)}`,
              label: "New field",
              type: "text",
              required: false,
            },
          ]);
        }}
      >
        Add field
      </button>
    </div>
  );
}

function TriggerEditor({
  trigger,
  agents,
  tasks,
  capabilities,
  hints,
  secrets,
  onChange,
  onSecrets,
}: {
  trigger: TriggerConfig;
  agents: readonly PickerOption[];
  tasks: readonly PickerOption[];
  capabilities: PanelCapabilities;
  hints: SecretHints[string] | undefined;
  secrets: SecretInput[string] | undefined;
  onChange: (trigger: TriggerConfig) => void;
  onSecrets: (secrets: SecretInput[string]) => void;
}) {
  const kinds: (readonly [string, string])[] = [
    ["manual", "Manual run"],
    ["schedule", "Schedule"],
    ["webhook", "Webhook"],
    ["form", "Form submission"],
    ["message", "Incoming message to the agent"],
    ["event", "Delegate event"],
    ...(capabilities.data || trigger.kind === "data" ? [["data", "Database change"] as const] : []),
  ];
  return (
    <div className="flex flex-col gap-4">
      <Field label="Starts when" htmlFor="trigger-kind">
        <Select
          id="trigger-kind"
          value={trigger.kind}
          options={kinds}
          onChange={(kind) => {
            const next = kinds.find(([option]) => option === kind)?.[0];
            if (next !== undefined) onChange(defaultTrigger(next as TriggerConfig["kind"]));
          }}
        />
      </Field>
      {trigger.kind === "manual" ? (
        <p className="field-hint text-pretty">
          Runs when you press Run. The input you give is {"{{trigger.body}}"}.
        </p>
      ) : null}
      {trigger.kind === "webhook" ? (
        <>
          <p className="field-hint text-pretty">
            Save, then create the signed address below. POST JSON to it; the body is{" "}
            {"{{trigger.body}}"} and query parameters are {"{{trigger.query}}"}.
          </p>
          <Field label="Check the sender's signature" htmlFor="trigger-verify">
            <Select
              id="trigger-verify"
              value={trigger.verify ?? "none"}
              options={WEBHOOK_VERIFY_SCHEMES.map(
                (scheme) => [scheme, WEBHOOK_VERIFY_LABELS[scheme]] as const,
              )}
              onChange={(value) => {
                const verify = WEBHOOK_VERIFY_SCHEMES.find((scheme) => scheme === value);
                onChange(
                  verify === undefined || verify === "none"
                    ? { kind: "webhook" }
                    : { kind: "webhook", verify },
                );
              }}
            />
          </Field>
          {(trigger.verify ?? "none") === "none" ? null : (
            <Field label="Signing secret" htmlFor="trigger-signing-secret">
              <input
                id="trigger-signing-secret"
                type="password"
                autoComplete="off"
                className={inputClass}
                placeholder={
                  hints?.signingSecret === undefined
                    ? "Paste the secret the sender signs with"
                    : `Saved (${hints.signingSecret}); paste a new one to replace it`
                }
                value={secrets?.signingSecret ?? ""}
                onChange={(event) => {
                  const value = event.target.value;
                  onSecrets(
                    value === ""
                      ? { ...secrets, signingSecret: undefined }
                      : { ...secrets, signingSecret: value },
                  );
                }}
              />
              <p className="field-hint text-pretty">
                Stored encrypted. Requests with a missing or wrong signature, or one signed more
                than 5 minutes ago, are refused with 401 and start no run.
              </p>
            </Field>
          )}
        </>
      ) : null}
      {trigger.kind === "schedule" ? (
        <SchedulePicker
          id="trigger-schedule"
          value={trigger.schedule}
          onChange={(schedule) => {
            onChange({ kind: "schedule", schedule });
          }}
        />
      ) : null}
      {trigger.kind === "form" ? (
        <>
          <Field label="Form title" htmlFor="form-title">
            <input
              id="form-title"
              className={inputClass}
              value={trigger.title}
              onChange={(event) => {
                onChange({ ...trigger, title: event.target.value });
              }}
            />
          </Field>
          <Field label="Intro (optional)" htmlFor="form-intro">
            <textarea
              id="form-intro"
              className={`${textareaClass} min-h-16`}
              value={trigger.intro}
              onChange={(event) => {
                onChange({ ...trigger, intro: event.target.value });
              }}
            />
          </Field>
          <FormFieldsEditor
            fields={trigger.fields}
            onChange={(fields) => {
              onChange({ ...trigger, fields });
            }}
          />
          <p className="field-hint">
            Each answer is <code>{"{{trigger.body.<name>}}"}</code>.
          </p>
        </>
      ) : null}
      {trigger.kind === "message" ? (
        <fieldset className="flex flex-col gap-2">
          <legend className="field-label mb-1.5">Messages that start it</legend>
          {WIRED_SOURCES.map(([source, label]) => (
            <label key={source} className="flex items-center gap-2 text-sm text-text">
              <input
                type="checkbox"
                className="size-4 shrink-0 accent-accent"
                checked={trigger.sources.includes(source)}
                onChange={(event) => {
                  const sources = event.target.checked
                    ? [...trigger.sources, source]
                    : trigger.sources.filter((entry) => entry !== source);
                  onChange({ kind: "message", sources });
                }}
              />
              {label}
            </label>
          ))}
          <p className="field-hint text-pretty">
            The message is <code>{"{{trigger.message}}"}</code>; the agent's own reply run is{" "}
            <code>{"{{trigger.runId}}"}</code>.
          </p>
        </fieldset>
      ) : null}
      {trigger.kind === "event" ? (
        <>
          <Field label="Event" htmlFor="event-kind">
            <Select
              id="event-kind"
              value={trigger.event}
              options={[
                ["agent.run.finished", "An agent run finished"],
                ["task.done", "A task finished"],
              ]}
              onChange={(event) => {
                onChange({
                  ...trigger,
                  event: event === "task.done" ? "task.done" : "agent.run.finished",
                });
              }}
            />
          </Field>
          <Field label="Agent" htmlFor="event-agent">
            <Select
              id="event-agent"
              value={trigger.agentId ?? ""}
              options={[
                ["", "Any agent"],
                ...agents.map((agent) => [agent.id, agent.label] as const),
              ]}
              onChange={(agentId) => {
                onChange({ ...trigger, agentId: agentId === "" ? null : agentId });
              }}
            />
          </Field>
          {trigger.event === "task.done" ? (
            <Field label="Task" htmlFor="event-task">
              <Select
                id="event-task"
                value={trigger.taskId ?? ""}
                options={[["", "Any task"], ...tasks.map((task) => [task.id, task.label] as const)]}
                onChange={(taskId) => {
                  onChange({ ...trigger, taskId: taskId === "" ? null : taskId });
                }}
              />
            </Field>
          ) : null}
          <Field label="Outcome" htmlFor="event-status">
            <Select
              id="event-status"
              value={trigger.status}
              options={[
                ["any", "Succeeded or failed"],
                ["succeeded", "Succeeded"],
                ["failed", "Failed"],
              ]}
              onChange={(status) => {
                onChange({
                  ...trigger,
                  status: status === "succeeded" || status === "failed" ? status : "any",
                });
              }}
            />
          </Field>
          <p className="field-hint text-pretty">
            Runs that a workflow started do not fire events, so workflows cannot loop.
          </p>
        </>
      ) : null}
      {trigger.kind === "data" ? (
        <>
          <Field label="Project id" htmlFor="data-project">
            <input
              id="data-project"
              className={`${inputClass} font-mono text-xs`}
              value={trigger.projectId}
              onChange={(event) => {
                onChange({ ...trigger, projectId: event.target.value });
              }}
            />
          </Field>
          <Field label="Table" htmlFor="data-table">
            <input
              id="data-table"
              className={`${inputClass} font-mono text-xs`}
              value={trigger.table}
              onChange={(event) => {
                onChange({ ...trigger, table: event.target.value });
              }}
            />
          </Field>
        </>
      ) : null}
    </div>
  );
}

function HeadersEditor({
  headers,
  onChange,
}: {
  headers: { name: string; value: string }[];
  onChange: (headers: { name: string; value: string }[]) => void;
}) {
  return (
    <div className="flex flex-col gap-2">
      {headers.map((header, index) => (
        <div key={index} className="flex min-w-0 gap-2">
          <input
            aria-label="Header name"
            className={`${inputClass} w-28 shrink-0 font-mono text-xs`}
            value={header.name}
            onChange={(event) => {
              onChange(
                headers.map((entry, at) =>
                  at === index ? { ...entry, name: event.target.value } : entry,
                ),
              );
            }}
          />
          <input
            aria-label="Header value"
            className={inputClass}
            value={header.value}
            onChange={(event) => {
              onChange(
                headers.map((entry, at) =>
                  at === index ? { ...entry, value: event.target.value } : entry,
                ),
              );
            }}
          />
          <button
            type="button"
            aria-label="Remove"
            title="Remove"
            className="btn btn-ghost btn-icon"
            onClick={() => {
              onChange(headers.filter((_entry, at) => at !== index));
            }}
          >
            <X aria-hidden="true" />
          </button>
        </div>
      ))}
      <button
        type="button"
        className={`${quietButton} self-start`}
        disabled={headers.length >= FLOW_LIMITS.headers}
        onClick={() => {
          onChange([...headers, { name: "", value: "" }]);
        }}
      >
        Add header
      </button>
    </div>
  );
}

interface StepEditorProps {
  nodeId: string;
  config: StepConfig;
  agents: readonly PickerOption[];
  tasks: readonly PickerOption[];
  capabilities: PanelCapabilities;
  hints: SecretHints[string] | undefined;
  secrets: SecretInput[string] | undefined;
  onChange: (config: StepConfig) => void;
  onSecrets: (secrets: SecretInput[string]) => void;
}

function StepEditor({
  nodeId,
  config,
  agents,
  tasks,
  capabilities,
  hints,
  secrets,
  onChange,
  onSecrets,
}: StepEditorProps) {
  const id = (name: string) => `${nodeId}-${name}`;
  switch (config.kind) {
    case "agent":
      return (
        <>
          <Field
            label="Agent"
            htmlFor={id("agent")}
            hint="Any agent in this workspace, so agents can hand work to each other."
          >
            <Select
              id={id("agent")}
              value={config.agentId}
              options={[
                ["", "Pick an agent"],
                ...agents.map((agent) => [agent.id, agent.label] as const),
              ]}
              onChange={(agentId) => {
                onChange({ ...config, agentId });
              }}
            />
          </Field>
          <Field
            label="Message"
            htmlFor={id("message")}
            hint="The reply is {{steps.<id>.output.text}}."
          >
            <textarea
              id={id("message")}
              className={textareaClass}
              value={config.message}
              onChange={(event) => {
                onChange({ ...config, message: event.target.value });
              }}
            />
          </Field>
        </>
      );
    case "task":
      return (
        <Field
          label="Task"
          htmlFor={id("task")}
          hint="Output is {{steps.<id>.output.text}} and, with a schema, {{steps.<id>.output.data}}."
        >
          <Select
            id={id("task")}
            value={config.taskId}
            options={[["", "Pick a task"], ...tasks.map((task) => [task.id, task.label] as const)]}
            onChange={(taskId) => {
              onChange({ ...config, taskId });
            }}
          />
        </Field>
      );
    case "http":
      return (
        <>
          <div className="grid grid-cols-2 gap-2">
            <Field label="Method" htmlFor={id("method")}>
              <Select
                id={id("method")}
                value={config.method}
                options={(["GET", "POST", "PUT", "PATCH", "DELETE"] as const).map(
                  (method) => [method, method] as const,
                )}
                onChange={(method) => {
                  const next =
                    (["GET", "POST", "PUT", "PATCH", "DELETE"] as const).find(
                      (option) => option === method,
                    ) ?? "POST";
                  onChange({ ...config, method: next });
                }}
              />
            </Field>
            <Field label="Response" htmlFor={id("capture")}>
              <Select
                id={id("capture")}
                value={config.capture}
                options={[
                  ["json", "Parse JSON"],
                  ["text", "Keep text"],
                ]}
                onChange={(capture) => {
                  onChange({ ...config, capture: capture === "text" ? "text" : "json" });
                }}
              />
            </Field>
          </div>
          <Field
            label="URL"
            htmlFor={id("url")}
            hint="https only; private and internal addresses are refused."
          >
            <input
              id={id("url")}
              className={`${inputClass} font-mono text-xs`}
              value={config.url}
              onChange={(event) => {
                onChange({ ...config, url: event.target.value });
              }}
            />
          </Field>
          <div className="flex flex-col gap-1.5">
            <span className="field-label">Headers</span>
            <HeadersEditor
              headers={config.headers}
              onChange={(headers) => {
                onChange({ ...config, headers });
              }}
            />
          </div>
          <div className="flex flex-col gap-2">
            <span className="field-label">
              Secret headers (stored encrypted, never shown again)
            </span>
            {config.secretHeaders.map((name, index) => (
              <div key={index} className="flex min-w-0 gap-2">
                <input
                  aria-label="Secret header name"
                  className={`${inputClass} w-28 shrink-0 font-mono text-xs`}
                  value={name}
                  onChange={(event) => {
                    onChange({
                      ...config,
                      secretHeaders: config.secretHeaders.map((entry, at) =>
                        at === index ? event.target.value : entry,
                      ),
                    });
                  }}
                />
                <input
                  aria-label={`Value for ${name}`}
                  type="password"
                  autoComplete="off"
                  className={inputClass}
                  placeholder={
                    hints?.headers?.includes(name) === true ? "Saved; type to replace" : "Value"
                  }
                  value={secrets?.headers?.[name] ?? ""}
                  onChange={(event) => {
                    onSecrets({
                      ...secrets,
                      headers: { ...secrets?.headers, [name]: event.target.value },
                    });
                  }}
                />
                <button
                  type="button"
                  aria-label="Remove"
                  title="Remove"
                  className="btn btn-ghost btn-icon"
                  onClick={() => {
                    onChange({
                      ...config,
                      secretHeaders: config.secretHeaders.filter((_entry, at) => at !== index),
                    });
                  }}
                >
                  <X aria-hidden="true" />
                </button>
              </div>
            ))}
            <button
              type="button"
              className={`${quietButton} self-start`}
              onClick={() => {
                onChange({ ...config, secretHeaders: [...config.secretHeaders, "Authorization"] });
              }}
            >
              Add secret header
            </button>
          </div>
          {config.method === "GET" ? null : (
            <Field
              label="Body"
              htmlFor={id("body")}
              hint="JSON bodies keep their shape: a value that is only {{…}} keeps its type."
            >
              <textarea
                id={id("body")}
                className={`${textareaClass} font-mono text-xs`}
                value={config.body}
                onChange={(event) => {
                  onChange({ ...config, body: event.target.value });
                }}
              />
            </Field>
          )}
        </>
      );
    case "notify":
      return (
        <>
          <Field label="Send to" htmlFor={id("channel")}>
            <Select
              id={id("channel")}
              value={config.channel}
              options={[
                ["slack", "Slack incoming webhook"],
                ["discord", "Discord webhook"],
                ["webhook", "Any webhook (JSON POST)"],
                ...(capabilities.email || config.channel === "email"
                  ? [["email", "Email"] as const]
                  : []),
              ]}
              onChange={(channel) => {
                const next =
                  (["slack", "discord", "webhook", "email"] as const).find(
                    (option) => option === channel,
                  ) ?? "slack";
                onChange({
                  ...config,
                  channel: next,
                  to: next === "email" ? (config.to ?? "") : null,
                });
              }}
            />
          </Field>
          {config.channel === "email" ? (
            <Field label="Recipient" htmlFor={id("to")}>
              <input
                id={id("to")}
                type="email"
                className={inputClass}
                value={config.to ?? ""}
                onChange={(event) => {
                  onChange({ ...config, to: event.target.value });
                }}
              />
            </Field>
          ) : (
            <Field
              label="Webhook URL"
              htmlFor={id("url")}
              hint={
                hints?.url === undefined
                  ? "Stored encrypted; it is never shown again."
                  : `Saved: ${hints.url}. Paste a new one to replace it.`
              }
            >
              <input
                id={id("url")}
                type="password"
                autoComplete="off"
                className={`${inputClass} font-mono text-xs`}
                placeholder={
                  hints?.url === undefined ? "https://hooks.slack.com/services/…" : "Saved"
                }
                value={secrets?.url ?? ""}
                onChange={(event) => {
                  const url = event.target.value;
                  onSecrets(url === "" ? { ...secrets, url: undefined } : { ...secrets, url });
                }}
              />
            </Field>
          )}
          <Field label="Message" htmlFor={id("text")}>
            <textarea
              id={id("text")}
              className={textareaClass}
              value={config.text}
              onChange={(event) => {
                onChange({ ...config, text: event.target.value });
              }}
            />
          </Field>
        </>
      );
    case "condition": {
      const problem = expressionProblem(config.expression);
      return (
        <Field
          label="Condition"
          htmlFor={id("expression")}
          hint={
            'Examples: steps.ask.output.text contains "urgent" · trigger.body.amount > 100 · exists(trigger.body.email) && !(trigger.body.test == true)'
          }
        >
          <input
            id={id("expression")}
            className={`${inputClass} font-mono text-xs`}
            aria-invalid={problem !== null}
            value={config.expression}
            onChange={(event) => {
              onChange({ ...config, expression: event.target.value });
            }}
          />
          <FieldError id={id("expression-error")} message={problem ?? undefined} />
        </Field>
      );
    }
    case "loop":
      return (
        <>
          <Field
            label="Items"
            htmlFor={id("items")}
            hint="A reference to a list, such as {{steps.lookup.output.body.rows}}."
          >
            <input
              id={id("items")}
              className={`${inputClass} font-mono text-xs`}
              value={config.items}
              onChange={(event) => {
                onChange({ ...config, items: event.target.value });
              }}
            />
          </Field>
          <Field label={`At most (cap ${String(FLOW_LIMITS.loopItems)})`} htmlFor={id("max")}>
            <input
              id={id("max")}
              type="number"
              min={1}
              max={FLOW_LIMITS.loopItems}
              className={`${inputClass} w-24`}
              value={config.max}
              onChange={(event) => {
                onChange({
                  ...config,
                  max: Math.max(1, Math.min(FLOW_LIMITS.loopItems, Number(event.target.value))),
                });
              }}
            />
          </Field>
          <Field
            label="For each item"
            htmlFor={id("body-kind")}
            hint="Inside, {{loop.item}} and {{loop.index}} are the current item."
          >
            <Select
              id={id("body-kind")}
              value={config.body.kind}
              options={[
                ["agent", "Call an agent"],
                ["task", "Run a task"],
                ["http", "HTTP request"],
                ["notify", "Send a notification"],
                ["transform", "Set data"],
              ]}
              onChange={(kind) => {
                const body = defaultStep(kind as StepConfig["kind"], agents, tasks) as LoopBody;
                onChange({ ...config, body });
              }}
            />
          </Field>
          <div className="flex flex-col gap-4 rounded-lg border border-border bg-surface-2/40 p-3">
            <StepEditor
              nodeId={`${nodeId}-body`}
              config={config.body}
              agents={agents}
              tasks={tasks}
              capabilities={capabilities}
              hints={hints}
              secrets={secrets}
              onChange={(body) => {
                onChange({ ...config, body: body as LoopBody });
              }}
              onSecrets={onSecrets}
            />
          </div>
        </>
      );
    case "transform":
      return (
        <div className="flex flex-col gap-2">
          <span className="field-label">
            Fields (each is <code className="font-normal">{"{{steps.<id>.output.<name>}}"}</code>)
          </span>
          {config.fields.map((field, index) => (
            <div key={index} className="flex min-w-0 gap-2">
              <input
                aria-label="Field name"
                className={`${inputClass} w-28 shrink-0 font-mono text-xs`}
                value={field.name}
                onChange={(event) => {
                  onChange({
                    ...config,
                    fields: config.fields.map((entry, at) =>
                      at === index ? { ...entry, name: event.target.value } : entry,
                    ),
                  });
                }}
              />
              <input
                aria-label="Field value"
                className={`${inputClass} font-mono text-xs`}
                value={field.value}
                onChange={(event) => {
                  onChange({
                    ...config,
                    fields: config.fields.map((entry, at) =>
                      at === index ? { ...entry, value: event.target.value } : entry,
                    ),
                  });
                }}
              />
              <button
                type="button"
                aria-label="Remove"
                title="Remove"
                className="btn btn-ghost btn-icon"
                disabled={config.fields.length === 1}
                onClick={() => {
                  onChange({
                    ...config,
                    fields: config.fields.filter((_entry, at) => at !== index),
                  });
                }}
              >
                <X aria-hidden="true" />
              </button>
            </div>
          ))}
          <button
            type="button"
            className={`${quietButton} self-start`}
            disabled={config.fields.length >= FLOW_LIMITS.transformFields}
            onClick={() => {
              onChange({
                ...config,
                fields: [
                  ...config.fields,
                  { name: `field_${String(config.fields.length + 1)}`, value: "" },
                ],
              });
            }}
          >
            Add field
          </button>
        </div>
      );
    case "wait":
      return (
        <Field
          label="Wait (seconds)"
          htmlFor={id("seconds")}
          hint="Up to one week. Long waits release the worker and resume from the queue."
        >
          <input
            id={id("seconds")}
            type="number"
            min={1}
            max={FLOW_LIMITS.waitSeconds}
            className={`${inputClass} w-32`}
            value={config.seconds}
            onChange={(event) => {
              onChange({ ...config, seconds: Math.max(1, Math.round(Number(event.target.value))) });
            }}
          />
        </Field>
      );
    case "data":
      return <p className="field-hint">Project data steps run through the project's own tables.</p>;
  }
}

export function upstreamIds(graph: FlowGraph, nodeId: string): string[] {
  const incoming = new Map<string, string[]>();
  for (const edge of graph.edges)
    incoming.set(edge.target, [...(incoming.get(edge.target) ?? []), edge.source]);
  const seen = new Set<string>();
  const stack = [...(incoming.get(nodeId) ?? [])];
  while (stack.length > 0) {
    const next = stack.pop();
    if (next === undefined || seen.has(next)) continue;
    seen.add(next);
    stack.push(...(incoming.get(next) ?? []));
  }
  return graph.nodes
    .filter((node) => node.kind === "step" && seen.has(node.id))
    .map((node) => node.id);
}

export function nodeIssues(node: FlowNode): string[] {
  const result =
    node.kind === "trigger" ? TriggerNodeSchema.safeParse(node) : StepNodeSchema.safeParse(node);
  return result.success
    ? []
    : result.error.issues.map(
        (issue) => `${issue.path.slice(1).join(".") || "node"}: ${issue.message}`,
      );
}

export function NodePanel({
  node,
  graph,
  agents,
  tasks,
  capabilities,
  hints,
  secrets,
  onChange,
  onSecrets,
  onDelete,
}: {
  node: FlowNode;
  graph: FlowGraph;
  agents: readonly PickerOption[];
  tasks: readonly PickerOption[];
  capabilities: PanelCapabilities;
  hints: SecretHints;
  secrets: SecretInput;
  onChange: (node: FlowNode) => void;
  onSecrets: (nodeId: string, secrets: SecretInput[string]) => void;
  onDelete: () => void;
}) {
  const issues = nodeIssues(node);
  const references = upstreamIds(graph, node.id);
  return (
    <aside
      aria-label="Node settings"
      className="card flex min-h-0 min-w-0 animate-fade-in flex-col @5xl:h-full @5xl:overflow-hidden"
    >
      <div className="flex shrink-0 flex-col gap-3 border-b border-border p-4">
        <p className="flex min-w-0 items-center justify-between gap-2 text-xs text-text-subtle">
          <span className="truncate">
            {node.kind === "trigger"
              ? `Trigger · ${TRIGGER_LABELS[node.trigger.kind]}`
              : `Step · ${STEP_LABELS[node.step.kind]}`}
          </span>
          <code className="min-w-0 truncate">{node.id}</code>
        </p>
        <div className="flex items-end gap-2">
          <div className="min-w-0 flex-1">
            <Field label="Label" htmlFor="node-label">
              <input
                id="node-label"
                className={inputClass}
                value={node.label}
                onChange={(event) => {
                  onChange({ ...node, label: event.target.value });
                }}
              />
            </Field>
          </div>
          {node.kind === "step" ? (
            <button type="button" className="btn btn-danger-ghost" onClick={onDelete}>
              Delete
            </button>
          ) : null}
        </div>
      </div>
      <div className="relative flex min-w-0 flex-col gap-4 p-4 @5xl:min-h-0 @5xl:flex-1 @5xl:overflow-y-auto @5xl:overscroll-contain">
        {issues.length === 0 ? null : (
          <ul
            className={`flex flex-col gap-1 rounded-lg border px-3 py-2 text-xs break-words ${toneClass.error}`}
            role="alert"
          >
            {issues.map((issue) => (
              <li key={issue}>{issue}</li>
            ))}
          </ul>
        )}
        {node.kind === "trigger" ? (
          <TriggerEditor
            trigger={node.trigger}
            agents={agents}
            tasks={tasks}
            capabilities={capabilities}
            hints={hints[node.id]}
            secrets={secrets[node.id]}
            onChange={(trigger) => {
              onChange({ ...node, trigger });
            }}
            onSecrets={(next) => {
              onSecrets(node.id, next);
            }}
          />
        ) : (
          <>
            <StepEditor
              nodeId={node.id}
              config={node.step}
              agents={agents}
              tasks={tasks}
              capabilities={capabilities}
              hints={hints[node.id]}
              secrets={secrets[node.id]}
              onChange={(step) => {
                onChange({ ...node, step });
              }}
              onSecrets={(next) => {
                onSecrets(node.id, next);
              }}
            />
            <div className="border-t border-border pt-4">
              <Field
                label="Retries when it fails"
                htmlFor="node-retries"
                hint="Waits 2 s, 4 s, then 8 s between tries. Connect the red handle to handle a final failure; otherwise the run stops."
              >
                <Select
                  id="node-retries"
                  value={String(node.retries)}
                  options={[
                    ["0", "No retries"],
                    ["1", "1 retry"],
                    ["2", "2 retries"],
                    ["3", "3 retries"],
                  ]}
                  onChange={(value) => {
                    onChange({
                      ...node,
                      retries: Math.max(0, Math.min(FLOW_LIMITS.retries, Number(value))),
                    });
                  }}
                />
              </Field>
            </div>
            {references.length === 0 ? null : (
              <div className="flex flex-col gap-1.5">
                <span className="field-label">Data from earlier steps</span>
                <p className="flex flex-wrap gap-1">
                  {references.map((id) => (
                    <code
                      key={id}
                      className="rounded-xs bg-surface-2 px-1 py-0.5 text-2xs break-all text-text-muted"
                    >{`{{steps.${id}.output}}`}</code>
                  ))}
                </p>
              </div>
            )}
          </>
        )}
      </div>
    </aside>
  );
}
