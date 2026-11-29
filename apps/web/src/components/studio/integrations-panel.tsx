"use client";

import {
  SECRET_NAME_PATTERN,
  type IntegrationKind,
  type IntegrationView,
  type ProjectSecretView,
} from "@delegate/studio";
import { ChevronDown, ExternalLink, RefreshCw } from "lucide-react";
import { useCallback, useEffect, useId, useMemo, useState } from "react";

import {
  createDataClient,
  type CatalogueEntry,
  type DataClient,
  type DataClientError,
  type IntegrationFieldView,
  type IntegrationsOverview,
  type IntegrationTest,
  type ModelProvider,
} from "@/lib/studio/data-client";
import { relativeTime } from "@/lib/studio/labels";
import { cn } from "@/lib/utils";

import { useNow } from "../run/primitives";
import { ConfirmAction, localError, RequestError } from "./database-panel";
import { StudioNotice } from "./notice";

export const INTEGRATIONS_COPY = {
  loading: "Loading integrations…",
  unavailable: "Integrations are not available on this deployment.",
  intro:
    "Keys are encrypted and saved for this project's builds and deploys. The generated app reads them on the server by these exact names; they are never shown again.",
  encryptionTitle: "Keys cannot be saved here",
  encryptionOff:
    "DELEGATE_ENCRYPTION_KEY is not set on this deployment, so Delegate cannot encrypt keys. Saving keys and variables is switched off until it is set.",
  variablesIntro:
    "Other environment variables your app needs. Values are encrypted; only the last characters are shown.",
  secretName: "Capitals, digits and underscores, starting with a letter.",
} as const;

const SERVER_FILLED = new Set(["AI_PROVIDER"]);

export function patternMismatch(
  field: Pick<IntegrationFieldView, "pattern">,
  value: string,
): boolean {
  const text = value.trim();
  if (text === "" || field.pattern === undefined) return false;
  try {
    return !new RegExp(field.pattern, "i").test(text);
  } catch {
    return false;
  }
}

export function visibleFields(
  entry: Pick<CatalogueEntry, "kind" | "fields">,
  provider: ModelProvider | null,
): IntegrationFieldView[] {
  return entry.fields.filter((field) => {
    if (SERVER_FILLED.has(field.env) && entry.kind === "model") return false;
    if (entry.kind === "model" && field.env === "AI_BASE_URL") return provider?.baseUrl === null;
    return true;
  });
}

type PanelState =
  | { kind: "loading" }
  | { kind: "error"; error: DataClientError }
  | { kind: "ready"; overview: IntegrationsOverview; refreshError: DataClientError | null };

export function IntegrationsPanel({ projectId }: { projectId: string }) {
  const client = useMemo(() => createDataClient(), []);
  const [state, setState] = useState<PanelState>({ kind: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [open, setOpen] = useState<IntegrationKind | null>(null);

  useEffect(() => {
    let active = true;
    void client.integrations(projectId).then((result) => {
      if (!active) return;
      setState(
        result.ok
          ? { kind: "ready", overview: result.data, refreshError: null }
          : { kind: "error", error: result.error },
      );
    });
    return () => {
      active = false;
    };
  }, [attempt, client, projectId]);

  const reload = useCallback(() => {
    void client.integrations(projectId).then((result) => {
      setState((current) =>
        result.ok
          ? { kind: "ready", overview: result.data, refreshError: null }
          : current.kind === "ready"
            ? { ...current, refreshError: result.error }
            : { kind: "error", error: result.error },
      );
    });
  }, [client, projectId]);

  if (state.kind === "loading")
    return (
      <div role="status" aria-busy="true" className="flex flex-col gap-4">
        <p className="sr-only">{INTEGRATIONS_COPY.loading}</p>
        <div className="flex flex-col gap-2">
          <div className="skeleton h-4 w-40" />
          <div className="skeleton h-3.5 w-3/4" />
        </div>
        <div className="auto-grid gap-3 [--auto-grid-min:14rem]">
          {[0, 1, 2, 3].map((card) => (
            <div key={card} className="card flex flex-col gap-2.5 p-3.5">
              <div className="skeleton h-4 w-24" />
              <div className="skeleton h-3 w-full" />
              <div className="skeleton h-3 w-2/3" />
              <div className="mt-1 flex items-center justify-between">
                <div className="skeleton h-5 w-20" />
                <div className="skeleton h-7 w-16 rounded-sm" />
              </div>
            </div>
          ))}
        </div>
      </div>
    );

  if (state.kind === "error") {
    if (state.error.code === "not_available")
      return (
        <StudioNotice role="status" title="Not available here">
          {INTEGRATIONS_COPY.unavailable}
        </StudioNotice>
      );
    return (
      <div className="flex flex-col gap-3">
        <RequestError error={state.error} title="Integrations could not be loaded" />
        <button
          type="button"
          className="btn btn-secondary btn-sm self-start"
          onClick={() => {
            setState({ kind: "loading" });
            setAttempt((count) => count + 1);
          }}
        >
          Try again
        </button>
      </div>
    );
  }

  const { overview } = state;
  return (
    <div className="@container flex min-w-0 flex-col gap-6">
      {overview.encryption ? null : (
        <StudioNotice role="status" tone="warning" title={INTEGRATIONS_COPY.encryptionTitle}>
          {INTEGRATIONS_COPY.encryptionOff}
        </StudioNotice>
      )}
      {state.refreshError === null ? null : (
        <RequestError error={state.refreshError} title="The latest state could not be loaded" />
      )}
      <section aria-labelledby="integrations-services" className="flex min-w-0 flex-col gap-3">
        <div className="flex min-w-0 flex-col gap-1">
          <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
            <h3 id="integrations-services" className="title-card">
              Services
              <span className="sr-only">
                {" "}
                · {overview.integrations.length} of {overview.catalogue.length} connected
              </span>
            </h3>
            <span aria-hidden="true" className="badge tabular">
              {overview.integrations.length} of {overview.catalogue.length} connected
            </span>
          </div>
          <p className="field-hint text-pretty">{INTEGRATIONS_COPY.intro}</p>
        </div>
        <ul className="auto-grid grid-flow-dense gap-3 [--auto-grid-min:14rem]">
          {overview.catalogue.map((entry) => (
            <IntegrationRow
              key={entry.kind}
              client={client}
              projectId={projectId}
              entry={entry}
              overview={overview}
              connected={overview.integrations.find((item) => item.kind === entry.kind) ?? null}
              open={open === entry.kind}
              onToggle={() => {
                setOpen((current) => (current === entry.kind ? null : entry.kind));
              }}
              onChanged={reload}
            />
          ))}
        </ul>
      </section>
      <VariablesSection
        client={client}
        projectId={projectId}
        secrets={overview.secrets.filter((secret) => secret.integration === null)}
        encryption={overview.encryption}
        onChanged={reload}
      />
    </div>
  );
}

function statusChip(connected: IntegrationView | null) {
  if (connected === null) return <span className="badge">not connected</span>;
  if (connected.lastTest === null) return <span className="badge badge-accent">connected</span>;
  return connected.lastTest.ok ? (
    <span className="badge badge-success">connected · test passed</span>
  ) : (
    <span className="badge badge-warning">connected · test failed</span>
  );
}

function IntegrationRow({
  client,
  projectId,
  entry,
  overview,
  connected,
  open,
  onToggle,
  onChanged,
}: {
  client: DataClient;
  projectId: string;
  entry: CatalogueEntry;
  overview: IntegrationsOverview;
  connected: IntegrationView | null;
  open: boolean;
  onToggle: () => void;
  onChanged: () => void;
}) {
  const id = useId();
  const now = useNow(open, 60_000);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ title: string; error: DataClientError } | null>(null);
  const [test, setTest] = useState<IntegrationTest | null>(null);
  const [status, setStatus] = useState("");
  const saved = overview.secrets.filter((secret) => secret.integration === entry.kind);

  const runTest = () => {
    setBusy(true);
    setError(null);
    setTest(null);
    void client.testIntegration(projectId, entry.kind).then((result) => {
      setBusy(false);
      if (!result.ok) {
        setError({ title: "The test did not run", error: result.error });
        return;
      }
      setTest(result.data);
      onChanged();
    });
  };

  const disconnect = () => {
    setBusy(true);
    setError(null);
    setTest(null);
    void client.disconnect(projectId, entry.kind).then((result) => {
      setBusy(false);
      if (!result.ok) {
        setError({ title: `${entry.name} was not disconnected`, error: result.error });
        return;
      }
      setStatus(`${entry.name} is disconnected and its saved keys are deleted.`);
      onChanged();
    });
  };

  const shown = test ?? connected?.lastTest ?? null;
  const settings = Object.entries(connected?.settings ?? {});

  return (
    <li className={cn("card flex min-w-0 flex-col", open && "col-span-full")}>
      <div className="flex min-w-0 flex-1 flex-col gap-2 p-3.5">
        <h4 className="title-card min-w-0 break-words">{entry.name}</h4>
        <p
          className={cn(
            "min-w-0 text-xs break-words text-text-muted text-pretty",
            !open && "line-clamp-2",
          )}
        >
          {entry.summary}
        </p>
        <div className="mt-auto flex min-w-0 flex-wrap items-center justify-between gap-2 pt-1">
          {statusChip(connected)}
          <button
            type="button"
            aria-expanded={open}
            aria-controls={`${id}-body`}
            onClick={onToggle}
            className="btn btn-secondary btn-xs"
          >
            {open ? "Close" : connected === null ? "Connect" : "Manage"}
            <span className="sr-only"> {entry.name}</span>
            <ChevronDown
              className={cn("transition-transform", open ? "rotate-180" : "")}
              aria-hidden="true"
            />
          </button>
        </div>
      </div>
      <div
        id={`${id}-body`}
        hidden={!open}
        className="@container flex min-w-0 animate-fade-in flex-col gap-4 border-t border-border p-4"
      >
        {open ? (
          <>
            {connected === null ? null : (
              <div className="card-muted flex min-w-0 flex-col gap-3 p-3">
                {saved.length === 0 && settings.length === 0 ? null : (
                  <dl className="flex min-w-0 flex-col divide-y divide-border rounded-md border border-border bg-surface font-mono text-xs">
                    {saved.map((secret) => (
                      <div
                        key={secret.name}
                        className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-3 px-3 py-2"
                      >
                        <dt className="min-w-0 break-all text-text">{secret.name}</dt>
                        <dd className="text-text-subtle">{secret.hint}</dd>
                      </div>
                    ))}
                    {settings
                      .filter(([name]) => !saved.some((secret) => secret.name === name))
                      .map(([name, value]) => (
                        <div
                          key={name}
                          className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-3 px-3 py-2"
                        >
                          <dt className="min-w-0 break-all text-text">{name}</dt>
                          <dd className="min-w-0 break-all text-text-muted">{value}</dd>
                        </div>
                      ))}
                  </dl>
                )}
                <div aria-live="polite" className="flex min-w-0 flex-col gap-1">
                  {shown === null ? (
                    <p className="text-xs text-text-subtle">Not tested yet.</p>
                  ) : (
                    <p className="flex min-w-0 flex-wrap items-center gap-2 text-xs text-text">
                      <span className={cn("badge", shown.ok ? "badge-success" : "badge-danger")}>
                        {shown.ok ? "passed" : "failed"}
                      </span>
                      <span className="min-w-0 break-words text-pretty">{shown.detail}</span>
                      {"at" in shown ? (
                        <span className="text-text-subtle tabular">
                          {relativeTime(shown.at, now)}
                        </span>
                      ) : null}
                    </p>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    disabled={busy}
                    aria-describedby={`${id}-test`}
                    onClick={runTest}
                  >
                    {busy ? (
                      <RefreshCw className="motion-safe:animate-spin" aria-hidden="true" />
                    ) : null}
                    {busy ? "Testing…" : "Test connection"}
                  </button>
                  <ConfirmAction
                    label="Disconnect"
                    prompt={`Disconnect ${entry.name} and delete its saved keys?`}
                    confirmLabel="Disconnect"
                    busy={busy}
                    onConfirm={disconnect}
                  />
                </div>
                <p id={`${id}-test`} className="field-hint text-pretty">
                  The test {entry.testLabel.charAt(0).toLowerCase()}
                  {entry.testLabel.slice(1)}.
                </p>
              </div>
            )}
            {entry.kind === "github" ? (
              <GithubConnect
                client={client}
                projectId={projectId}
                login={overview.github.login}
                connectPath={overview.github.connectPath}
                connected={connected !== null}
                onConnected={() => {
                  setTest(null);
                  setStatus("GitHub is linked to this project.");
                  onChanged();
                }}
              />
            ) : (
              <ConnectForm
                key={connected?.updatedAt ?? "new"}
                client={client}
                projectId={projectId}
                entry={entry}
                providers={overview.providers}
                encryption={overview.encryption}
                connected={connected !== null}
                onConnected={() => {
                  setTest(null);
                  setStatus(`${entry.name} keys are saved.`);
                  onChanged();
                }}
              />
            )}
            <a
              href={entry.docsUrl}
              target="_blank"
              rel="noreferrer noopener"
              className="link inline-flex items-center gap-1 self-start text-xs"
            >
              {entry.name} documentation
              <ExternalLink className="size-3" aria-hidden="true" />
              <span className="sr-only">(opens in a new tab)</span>
            </a>
            {error === null ? null : <RequestError error={error.error} title={error.title} />}
          </>
        ) : null}
      </div>
      <p role="status" className="sr-only">
        {status}
      </p>
    </li>
  );
}

function GithubConnect({
  client,
  projectId,
  login,
  connectPath,
  connected,
  onConnected,
}: {
  client: DataClient;
  projectId: string;
  login: string | null;
  connectPath: string;
  connected: boolean;
  onConnected: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<DataClientError | null>(null);
  if (login === null)
    return (
      <div className="flex flex-col gap-3">
        <p className="text-sm text-text-muted text-pretty">
          Connect GitHub to Delegate first; pull requests go through that connection.
        </p>
        <a href={connectPath} className="btn btn-secondary btn-sm self-start">
          Connect GitHub
        </a>
      </div>
    );
  const link = () => {
    setBusy(true);
    setError(null);
    void client.connect(projectId, { kind: "github", values: {} }).then((result) => {
      setBusy(false);
      if (!result.ok) {
        setError(result.error);
        return;
      }
      onConnected();
    });
  };
  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm text-text-muted text-pretty">
        Delegate is connected to GitHub as <span className="font-medium text-text">@{login}</span>.
        {connected
          ? " This project uses that account."
          : " Link it to this project to open pull requests."}
      </p>
      {connected ? null : (
        <button
          type="button"
          className="btn btn-primary btn-sm self-start"
          disabled={busy}
          onClick={link}
        >
          {busy ? "Linking…" : `Link @${login}`}
        </button>
      )}
      {error === null ? null : <RequestError error={error} title="GitHub was not linked" />}
    </div>
  );
}

function ConnectForm({
  client,
  projectId,
  entry,
  providers,
  encryption,
  connected,
  onConnected,
}: {
  client: DataClient;
  projectId: string;
  entry: CatalogueEntry;
  providers: readonly ModelProvider[];
  encryption: boolean;
  connected: boolean;
  onConnected: () => void;
}) {
  const id = useId();
  const [values, setValues] = useState<Record<string, string>>({});
  const [providerId, setProviderId] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<DataClientError | null>(null);
  const provider = providers.find((candidate) => candidate.id === providerId) ?? null;
  const fields = visibleFields(entry, provider);
  const missing = fields.filter(
    (field) => field.required && (values[field.env] ?? "").trim() === "",
  );
  const needsProvider = entry.kind === "model" && provider === null;
  const canSave = encryption && !busy && missing.length === 0 && !needsProvider;

  const submit = () => {
    if (!encryption) {
      setError(localError(INTEGRATIONS_COPY.encryptionOff));
      return;
    }
    const payload: Record<string, string> = {};
    for (const field of fields) {
      const value = (values[field.env] ?? "").trim();
      if (value !== "") payload[field.env] = value;
    }
    setBusy(true);
    setError(null);
    void client
      .connect(projectId, {
        kind: entry.kind,
        values: payload,
        ...(entry.kind === "model" && provider !== null ? { provider: provider.id } : {}),
      })
      .then((result) => {
        setBusy(false);
        if (!result.ok) {
          setError(result.error);
          return;
        }
        setValues({});
        onConnected();
      });
  };

  return (
    <form
      className="grid min-w-0 grid-cols-1 gap-3 @md:grid-cols-2"
      aria-label={connected ? `Replace ${entry.name} keys` : `Connect ${entry.name}`}
      onSubmit={(event) => {
        event.preventDefault();
        if (canSave) submit();
      }}
    >
      {connected ? (
        <p className="text-xs text-text-muted text-pretty @md:col-span-2">
          Saving again replaces the keys above; fill in every required field.
        </p>
      ) : null}
      {entry.kind === "model" ? (
        <div className="flex min-w-0 flex-col gap-1.5 @md:col-span-2">
          <label htmlFor={`${id}-provider`} className="field-label">
            Provider
          </label>
          <select
            id={`${id}-provider`}
            className="field"
            value={providerId}
            disabled={!encryption}
            onChange={(event) => {
              setProviderId(event.target.value);
            }}
          >
            <option value="">Choose a provider</option>
            {providers.map((candidate) => (
              <option key={candidate.id} value={candidate.id}>
                {candidate.name}
              </option>
            ))}
          </select>
          {provider === null ? null : (
            <p className="field-hint text-pretty">
              {provider.baseUrl === null ? (
                "This provider needs the base URL of your endpoint."
              ) : (
                <>
                  Calls go to <span className="font-mono break-all">{provider.baseUrl}</span>.
                </>
              )}{" "}
              <a href={provider.docsUrl} target="_blank" rel="noreferrer noopener" className="link">
                Get a {provider.name} key
                <span className="sr-only"> (opens in a new tab)</span>
              </a>
            </p>
          )}
        </div>
      ) : null}
      {fields.map((field) => {
        const value = values[field.env] ?? "";
        const mismatch = patternMismatch(field, value);
        return (
          <div key={field.env} className="flex min-w-0 flex-col gap-1.5">
            <label
              htmlFor={`${id}-${field.env}`}
              className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-2"
            >
              <span className="field-label">
                {field.label}
                {field.required ? "" : " (optional)"}
              </span>
              <span className="font-mono text-2xs break-all text-text-subtle">{field.env}</span>
            </label>
            <input
              id={`${id}-${field.env}`}
              type={field.secret ? "password" : "text"}
              className="field font-mono"
              value={value}
              required={field.required}
              autoComplete="off"
              spellCheck={false}
              disabled={!encryption}
              aria-invalid={mismatch}
              aria-describedby={`${id}-${field.env}-help`}
              onChange={(event) => {
                setValues((current) => ({ ...current, [field.env]: event.target.value }));
              }}
            />
            <p
              id={`${id}-${field.env}-help`}
              className={cn("text-pretty", mismatch ? "text-xs text-warning" : "field-hint")}
            >
              {mismatch ? `This does not look right. ${field.help}` : field.help}
            </p>
          </div>
        );
      })}
      <button
        type="submit"
        className="btn btn-primary btn-sm justify-self-start @md:col-span-2"
        disabled={!canSave}
      >
        {busy ? "Saving…" : connected ? "Replace keys" : `Connect ${entry.name}`}
      </button>
      {error === null ? null : (
        <div className="min-w-0 @md:col-span-2">
          <RequestError
            error={error}
            title={connected ? "The keys were not replaced" : `${entry.name} was not connected`}
          />
        </div>
      )}
    </form>
  );
}

function VariablesSection({
  client,
  projectId,
  secrets,
  encryption,
  onChanged,
}: {
  client: DataClient;
  projectId: string;
  secrets: readonly ProjectSecretView[];
  encryption: boolean;
  onChanged: () => void;
}) {
  const id = useId();
  const now = useNow(true, 60_000);
  const [name, setName] = useState("");
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ title: string; error: DataClientError } | null>(null);
  const [status, setStatus] = useState("");
  const trimmed = name.trim();
  const nameProblem = trimmed !== "" && !SECRET_NAME_PATTERN.test(trimmed);
  const canSave = encryption && !busy && trimmed !== "" && !nameProblem && value !== "";

  const save = () => {
    setBusy(true);
    setError(null);
    void client.saveSecret(projectId, { name: trimmed, value }).then((result) => {
      setBusy(false);
      if (!result.ok) {
        setError({ title: `${trimmed} was not saved`, error: result.error });
        return;
      }
      setStatus(`${trimmed} is saved.`);
      setName("");
      setValue("");
      onChanged();
    });
  };

  const remove = (secret: string) => {
    setBusy(true);
    setError(null);
    void client.removeSecret(projectId, secret).then((result) => {
      setBusy(false);
      if (!result.ok) {
        setError({ title: `${secret} was not removed`, error: result.error });
        return;
      }
      setStatus(`${secret} is removed.`);
      onChanged();
    });
  };

  return (
    <section aria-labelledby={`${id}-variables`} className="flex min-w-0 flex-col gap-3">
      <div className="flex min-w-0 flex-col gap-1">
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
          <h3 id={`${id}-variables`} className="title-card">
            Variables
            <span className="sr-only"> · {secrets.length}</span>
          </h3>
          <span aria-hidden="true" className="badge tabular">
            {secrets.length}
          </span>
        </div>
        <p className="field-hint text-pretty">{INTEGRATIONS_COPY.variablesIntro}</p>
      </div>
      <div className="card flex min-w-0 flex-col">
        {secrets.length === 0 ? (
          <p className="px-4 py-3 text-sm text-text-subtle">
            No variables yet. Add a name and a value below.
          </p>
        ) : (
          <ul
            aria-label="Project variables"
            className="stagger flex min-w-0 flex-col divide-y divide-border"
          >
            {secrets.map((secret) => (
              <li
                key={secret.name}
                className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 py-2 pr-2 pl-4"
              >
                <span className="min-w-0 font-mono text-xs break-all text-text">{secret.name}</span>
                <span className="font-mono text-2xs text-text-subtle">{secret.hint}</span>
                <span className="text-2xs text-text-subtle tabular">
                  updated {relativeTime(secret.updatedAt, now)}
                </span>
                <span className="ml-auto">
                  <ConfirmAction
                    compact
                    label="Remove"
                    prompt={`Remove ${secret.name}? Builds stop receiving it.`}
                    confirmLabel="Remove"
                    busy={busy}
                    onConfirm={() => {
                      remove(secret.name);
                    }}
                  />
                </span>
              </li>
            ))}
          </ul>
        )}
        <form
          className="grid min-w-0 grid-cols-1 gap-3 border-t border-border bg-surface-2/40 p-4 @md:grid-cols-2"
          aria-label="Add a variable"
          onSubmit={(event) => {
            event.preventDefault();
            if (canSave) save();
          }}
        >
          <div className="flex min-w-0 flex-col gap-1.5">
            <label htmlFor={`${id}-name`} className="field-label">
              Name
            </label>
            <input
              id={`${id}-name`}
              className="field font-mono"
              value={name}
              maxLength={64}
              autoComplete="off"
              spellCheck={false}
              disabled={!encryption}
              aria-invalid={nameProblem}
              aria-describedby={`${id}-name-hint`}
              onChange={(event) => {
                setName(event.target.value.toUpperCase());
              }}
              placeholder="MAPS_API_KEY"
            />
          </div>
          <div className="flex min-w-0 flex-col gap-1.5">
            <label htmlFor={`${id}-value`} className="field-label">
              Value
            </label>
            <input
              id={`${id}-value`}
              type="password"
              className="field font-mono"
              value={value}
              autoComplete="off"
              spellCheck={false}
              disabled={!encryption}
              onChange={(event) => {
                setValue(event.target.value);
              }}
            />
          </div>
          <p
            id={`${id}-name-hint`}
            className={cn("@md:col-span-2", nameProblem ? "text-xs text-warning" : "field-hint")}
          >
            {INTEGRATIONS_COPY.secretName}
          </p>
          <button
            type="submit"
            className="btn btn-secondary btn-sm justify-self-start @md:col-span-2"
            disabled={!canSave}
          >
            {busy ? "Saving…" : "Save variable"}
          </button>
        </form>
      </div>
      <p role="status" className="sr-only">
        {status}
      </p>
      {error === null ? null : <RequestError error={error.error} title={error.title} />}
    </section>
  );
}
