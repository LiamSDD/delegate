"use client";

import {
  AGENT_SPEC_LIMITS,
  AGENT_TEMPLATES,
  type AgentSpec,
  type AgentTemplate,
  agentSlugFrom,
} from "@delegate/runtime";
import { type ReactNode, useState } from "react";

import { saveAgent } from "./client";
import { BUILDER_COPY, blankSpec, checkSpec, errorsUnder } from "./draft";
import { EvalEditor } from "./eval-editor";
import {
  FieldError,
  inputClass,
  primaryButton,
  quietButton,
  Section,
  textareaClass,
  toneClass,
} from "./fields";
import { KnowledgeEditor } from "./knowledge-editor";
import { TestChat } from "./test-chat";
import { type ConnectorOption, offeredTools, ToolPicker, usableConnectors } from "./tool-picker";
import { TriggerEditor } from "./trigger-editor";
import { WebhookToken } from "./webhook-token";

export interface AgentBuilderInitial {
  spec: AgentSpec;
  agentId: string | null;
  version: number | null;
  webhookTokenPrefix?: string | null;
}

const ROLE_LABELS: Record<AgentSpec["roles"]["main"], string> = {
  worker: "Worker: the default for most agents",
  planner: "Planner: the strongest model, slower",
  fast: "Fast: quick, for short answers",
};

const CONNECTOR_TEMPLATES = new Set(["support-triage", "crm-follow-up"]);

function TemplatePicker({
  templates,
  connectors,
  onPick,
}: {
  templates: readonly AgentTemplate[];
  connectors: readonly ConnectorOption[];
  onPick: (spec: AgentSpec) => void;
}) {
  const usable = usableConnectors(connectors);
  const [chosen, setChosen] = useState(templates[0]?.id ?? "");
  const [name, setName] = useState("");
  const [url, setUrl] = useState("");
  const [connectorId, setConnectorId] = useState(usable[0]?.id ?? "");
  const [error, setError] = useState<string | null>(null);
  const template = templates.find((candidate) => candidate.id === chosen);
  return (
    <form
      className="flex flex-col gap-5"
      onSubmit={(event) => {
        event.preventDefault();
        if (template === undefined) return;
        const connector = usable.find((candidate) => candidate.id === connectorId);
        try {
          onPick(
            template.build({
              name: name.trim() === "" ? template.title : name,
              ...(url.trim() === ""
                ? {}
                : { url: /^https?:\/\//i.test(url.trim()) ? url.trim() : `https://${url.trim()}` }),
              ...(connector === undefined || !CONNECTOR_TEMPLATES.has(template.id)
                ? {}
                : {
                    connector: {
                      connectorId: connector.id,
                      name: connector.name,
                      tools: offeredTools(connector).map((tool) => tool.name),
                    },
                  }),
            }),
          );
          setError(null);
        } catch (failure) {
          setError(failure instanceof Error ? failure.message : "This template could not be used.");
        }
      }}
    >
      <fieldset className="grid grid-cols-1 gap-3 md:grid-cols-2">
        <legend className="sr-only">Template</legend>
        {templates.map((candidate) => (
          <label
            key={candidate.id}
            htmlFor={`template-${candidate.id}`}
            className={`flex cursor-pointer items-start gap-3 rounded-lg border px-4 py-3 ${
              candidate.id === chosen
                ? "border-border-strong bg-surface-2"
                : "border-border bg-surface"
            }`}
          >
            <input
              id={`template-${candidate.id}`}
              type="radio"
              name="template"
              className="mt-1 size-4 shrink-0 accent-current"
              checked={candidate.id === chosen}
              onChange={() => {
                setChosen(candidate.id);
              }}
            />
            <span className="flex min-w-0 flex-col gap-1">
              <span className="text-sm font-medium text-text">{candidate.title}</span>
              <span className="text-xs text-pretty text-text-muted">{candidate.description}</span>
            </span>
          </label>
        ))}
      </fieldset>
      <div className="grid max-w-2xl grid-cols-1 gap-4 sm:grid-cols-2">
        <div className="flex flex-col gap-1.5">
          <label htmlFor="template-name" className="text-sm text-text">
            Name
          </label>
          <input
            id="template-name"
            className={inputClass}
            maxLength={AGENT_SPEC_LIMITS.nameChars}
            placeholder={template?.title ?? "Agent name"}
            value={name}
            onChange={(event) => {
              setName(event.target.value);
            }}
          />
        </div>
        {chosen === "site-assistant" ? (
          <div className="flex flex-col gap-1.5">
            <label htmlFor="template-url" className="text-sm text-text">
              Website
            </label>
            <input
              id="template-url"
              className={inputClass}
              inputMode="url"
              placeholder="acme.example"
              value={url}
              onChange={(event) => {
                setUrl(event.target.value);
              }}
            />
          </div>
        ) : null}
        {CONNECTOR_TEMPLATES.has(chosen) && usable.length > 0 ? (
          <div className="flex flex-col gap-1.5">
            <label htmlFor="template-connector" className="text-sm text-text">
              Connector
            </label>
            <select
              id="template-connector"
              className={inputClass}
              value={connectorId}
              onChange={(event) => {
                setConnectorId(event.target.value);
              }}
            >
              {usable.map((connector) => (
                <option key={connector.id} value={connector.id}>
                  {connector.name}
                </option>
              ))}
            </select>
          </div>
        ) : null}
      </div>
      {error === null ? null : (
        <p className={`rounded-md border px-3 py-2 text-sm ${toneClass.error}`} role="alert">
          {error}
        </p>
      )}
      <button type="submit" className={`${quietButton} self-start`}>
        Start from this template
      </button>
    </form>
  );
}

function TextField({
  id,
  label,
  value,
  error,
  hint,
  maxLength,
  multiline,
  onChange,
  onBlur,
}: {
  id: string;
  label: string;
  value: string;
  error: string | undefined;
  hint?: ReactNode;
  maxLength: number;
  multiline?: boolean;
  onChange: (value: string) => void;
  onBlur?: () => void;
}) {
  const shared = {
    id,
    value,
    maxLength,
    "aria-invalid": error !== undefined,
    "aria-describedby": `${id}-error`,
    onBlur,
  };
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <label htmlFor={id} className="text-sm text-text">
        {label}
      </label>
      {multiline === true ? (
        <textarea
          {...shared}
          className={`${textareaClass} min-h-40`}
          onChange={(event) => {
            onChange(event.target.value);
          }}
        />
      ) : (
        <input
          {...shared}
          className={inputClass}
          onChange={(event) => {
            onChange(event.target.value);
          }}
        />
      )}
      {hint === undefined ? null : <p className="text-xs text-text-subtle">{hint}</p>}
      <FieldError id={`${id}-error`} message={error} />
    </div>
  );
}

export function AgentBuilder({
  initial,
  templates = AGENT_TEMPLATES,
  connectors,
  triggersEnabled = false,
  fetchImpl,
}: {
  initial?: AgentBuilderInitial;
  templates?: readonly AgentTemplate[];
  connectors: readonly ConnectorOption[];
  triggersEnabled?: boolean;
  fetchImpl?: typeof fetch;
}) {
  const [spec, setSpec] = useState<AgentSpec>(initial?.spec ?? blankSpec());
  const [agentId, setAgentId] = useState(initial?.agentId ?? null);
  const [version, setVersion] = useState(initial?.version ?? null);
  const [slugEdited, setSlugEdited] = useState(initial !== undefined);
  const [touched, setTouched] = useState<ReadonlySet<string>>(new Set());
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<{ tone: keyof typeof toneClass; text: string } | null>(null);
  const [picked, setPicked] = useState(initial !== undefined);

  const check = checkSpec(spec);
  const errors = check.ok ? {} : check.errors;
  const shown = (path: string) => (touched.has(path) || picked ? errors[path] : undefined);
  const touch = (path: string) => {
    setTouched((current) => new Set([...current, path]));
  };
  const change = (next: Partial<AgentSpec>) => {
    setSpec((current) => ({ ...current, ...next }));
  };

  const save = async () => {
    if (!check.ok || saving) return;
    setSaving(true);
    setNotice(null);
    try {
      const saved = await saveAgent(
        fetchImpl ?? ((input, init) => fetch(input, init)),
        check.spec,
        agentId === null || version === null ? null : { agentId, version },
      );
      setAgentId(saved.id);
      setVersion(saved.version);
      setSpec(check.spec);
      if (agentId === null) window.history.replaceState(null, "", `/agents/${saved.id}/edit`);
      setNotice({
        tone: "ok",
        text:
          saved.indexRunId === null || saved.indexRunId === undefined
            ? `Saved as version ${String(saved.version)}.`
            : `Saved. Indexing the website in run ${saved.indexRunId.slice(0, 8)}; the agent cites it once that run finishes.`,
      });
    } catch (failure) {
      setNotice({
        tone: "error",
        text: failure instanceof Error ? failure.message : "The agent could not be saved.",
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="flex flex-col gap-10">
      {agentId === null ? (
        <Section
          id="builder-template"
          title="Start from a template"
          lede="Each template fills in the instructions, tools and knowledge. You can change every part before saving."
        >
          <TemplatePicker
            templates={templates}
            connectors={connectors}
            onPick={(next) => {
              setSpec(next);
              setSlugEdited(false);
              setPicked(true);
              setTouched(new Set());
            }}
          />
          {picked ? null : (
            <p className="text-xs text-text-subtle">Or fill in the fields below from scratch.</p>
          )}
        </Section>
      ) : null}

      <Section
        id="builder-basics"
        title="Instructions"
        lede="What the agent is for and how it should answer. Security does not depend on these words: tools, approvals and the quarantined reader are enforced in the runtime."
      >
        <div className="grid max-w-3xl grid-cols-1 gap-4 sm:grid-cols-2">
          <TextField
            id="agent-name"
            label="Name"
            value={spec.name}
            error={shown("name")}
            maxLength={AGENT_SPEC_LIMITS.nameChars}
            onBlur={() => {
              touch("name");
            }}
            onChange={(name) => {
              change(slugEdited ? { name } : { name, slug: agentSlugFrom(name) });
            }}
          />
          <TextField
            id="agent-slug"
            label="Slug"
            value={spec.slug}
            error={shown("slug")}
            hint="Used in the API, the CLI and MCP tool names."
            maxLength={48}
            onBlur={() => {
              touch("slug");
            }}
            onChange={(slug) => {
              setSlugEdited(true);
              change({ slug });
            }}
          />
        </div>
        <div className="flex max-w-3xl flex-col gap-4">
          <TextField
            id="agent-description"
            label="Description"
            value={spec.description}
            error={shown("description")}
            maxLength={1024}
            onBlur={() => {
              touch("description");
            }}
            onChange={(description) => {
              change({ description });
            }}
          />
          <TextField
            id="agent-instructions"
            label="Instructions"
            value={spec.instructions}
            error={shown("instructions")}
            hint={`${String(spec.instructions.length)} of ${String(AGENT_SPEC_LIMITS.instructionsChars)} characters`}
            maxLength={AGENT_SPEC_LIMITS.instructionsChars}
            multiline
            onBlur={() => {
              touch("instructions");
            }}
            onChange={(instructions) => {
              change({ instructions });
            }}
          />
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="flex flex-col gap-1.5">
              <label htmlFor="agent-role" className="text-sm text-text">
                Model
              </label>
              <select
                id="agent-role"
                className={inputClass}
                value={spec.roles.main}
                onChange={(event) => {
                  const main = event.target.value;
                  if (main === "worker" || main === "planner" || main === "fast")
                    change({ roles: { main } });
                }}
              >
                {(Object.keys(ROLE_LABELS) as AgentSpec["roles"]["main"][]).map((role) => (
                  <option key={role} value={role}>
                    {ROLE_LABELS[role]}
                  </option>
                ))}
              </select>
              <p className="text-xs text-text-subtle">
                Uses your own model for this role when you set one in Settings, Models.
              </p>
            </div>
            <fieldset className="flex flex-col gap-2">
              <legend className="mb-1.5 text-sm text-text">Changes and started runs</legend>
              {(["ask", "deny"] as const).map((mode) => (
                <label
                  key={mode}
                  htmlFor={`side-effects-${mode}`}
                  className="flex items-start gap-2 text-sm"
                >
                  <input
                    id={`side-effects-${mode}`}
                    type="radio"
                    name="side-effects"
                    className="mt-0.5 size-4 shrink-0 accent-current"
                    checked={spec.approvals.sideEffects === mode}
                    onChange={() => {
                      change({ approvals: { sideEffects: mode } });
                    }}
                  />
                  <span className="text-text-muted">
                    {mode === "ask" ? BUILDER_COPY.askMode : BUILDER_COPY.denyMode}
                  </span>
                </label>
              ))}
            </fieldset>
          </div>
        </div>
      </Section>

      <Section
        id="builder-tools"
        title="Tools"
        lede="The agent can call only what is ticked here. Tools that change things wait for an approval, or are not offered at all when changes are set to never."
      >
        <ToolPicker
          tools={spec.tools}
          connectors={connectors}
          errors={errorsUnder(errors, "tools")}
          onChange={(tools) => {
            change({ tools });
          }}
        />
      </Section>

      <Section
        id="builder-knowledge"
        title="Knowledge"
        lede="What the agent answers from besides its tools. Website pages and notes are read as untrusted data and cited."
      >
        <KnowledgeEditor
          knowledge={spec.knowledge}
          errors={errors}
          onChange={(knowledge) => {
            change({ knowledge });
          }}
        />
      </Section>

      <Section
        id="builder-triggers"
        title="Triggers"
        lede="What starts the agent. Every start is a run with its own event log and approvals."
      >
        <TriggerEditor
          triggers={spec.triggers}
          errors={errors}
          onChange={(triggers) => {
            change({ triggers });
          }}
          {...(agentId === null || !triggersEnabled
            ? {}
            : {
                webhook: (
                  <WebhookToken
                    agentId={agentId}
                    tokenPrefix={initial?.webhookTokenPrefix ?? null}
                    {...(fetchImpl === undefined ? {} : { fetchImpl })}
                  />
                ),
              })}
        />
      </Section>

      <Section
        id="builder-evals"
        title="Checks"
        lede="Messages the agent should handle, with the phrases its reply must and must not contain."
      >
        <EvalEditor
          evals={spec.evals}
          errors={errors}
          onChange={(evals) => {
            change({ evals });
          }}
        />
      </Section>

      <div className="sticky bottom-0 z-10 -mx-6 flex flex-col gap-2 border-t border-border bg-surface/95 px-6 py-4 backdrop-blur sm:flex-row sm:items-center sm:gap-4">
        <button
          type="button"
          className={primaryButton}
          disabled={!check.ok || saving}
          onClick={() => {
            void save();
          }}
        >
          {saving ? "Saving…" : "Save agent"}
        </button>
        {check.ok ? null : (
          <p className="text-xs text-text-muted">
            {spec.name.trim() === "" && spec.instructions.trim() === ""
              ? "Pick a template or write a name and instructions to save."
              : `${BUILDER_COPY.invalid} ${Object.keys(errors).slice(0, 4).join(", ")}`}
          </p>
        )}
        {notice === null ? null : (
          <p
            className={`rounded-md border px-3 py-2 text-sm ${toneClass[notice.tone]}`}
            role="status"
          >
            {notice.text}
          </p>
        )}
      </div>

      <Section
        id="builder-test"
        title="Test chat"
        lede="Talk to the saved agent. Each message starts a real run you can open, with every tool call and approval in its event log."
      >
        <TestChat agentId={agentId} {...(fetchImpl === undefined ? {} : { fetchImpl })} />
      </Section>
    </div>
  );
}
