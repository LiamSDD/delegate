"use client";

import {
  HOSTING_COPY,
  type DeployRecord,
  type DomainList,
  type DomainView,
  type HostingTier,
  type LogLine,
  type PreviewState,
  type ProjectHosting,
} from "@delegate/studio";
import { Check, Copy, ExternalLink } from "lucide-react";
import { useCallback, useEffect, useId, useState } from "react";

import { hostingClient, isActiveDeploy, type HostingResult } from "@/lib/studio/hosting-client";
import { cn } from "@/lib/utils";

import { actionButton, Chip, primaryButton, type Tone } from "../run/primitives";
import { ConnectedAccount, ConnectVercelForm } from "./connect-vercel";
import { HostPanel } from "./host-panel";

export const DEPLOY_PANEL_COPY = {
  loading: "Loading hosting…",
  preview: "Live preview",
  previewInPlace: "This project previews in place in the Preview pane; no sandbox is needed.",
  startPreview: "Start live preview",
  stopPreview: "Stop",
  openPreview: "Open the live preview",
  hosting: "Your Vercel account",
  deploy: "Deploy",
  deployVersion: (number: number) => `Deploy version ${String(number)}`,
  deploying: "Starting the deploy…",
  noHead: "Build a version first, then deploy it.",
  notApproved: "The latest version did not pass its checks, so it cannot be deployed yet.",
  autoDeploy: "Auto-deploy",
  env: "Environment variables",
  noEnv: "No environment variables are set for this project.",
  history: "Deploy history",
  noHistory: "No deploys yet.",
  logs: "Logs",
  buildLogs: "Build log",
  runtimeLogs: "Runtime log",
  noLogs: "No log lines yet.",
  redeploy: "Redeploy",
  rollback: "Roll back to this",
  domains: "Custom domains",
  defaultUrl: "Default address",
  addDomain: "Add domain",
  domainLabel: "Domain",
  verify: "Verify",
  recheck: "Recheck",
  remove: "Remove",
  deployFirst: "Deploy once to give this project an address, then add your own domain.",
  noDomains: "No custom domains yet.",
  copy: "Copy",
  copied: "Copied",
  advanced: "Advanced: deploy to your own Vercel",
} as const;

const STATUS_TONE: Record<string, Tone> = {
  uploading: "accent",
  building: "accent",
  starting: "accent",
  ready: "success",
  running: "success",
  valid: "success",
  failed: "danger",
  misconfigured: "warning",
  pending: "warning",
  canceled: "neutral",
  stopped: "neutral",
  live: "success",
  deploying: "accent",
  suspended: "danger",
  claimed: "neutral",
  blocked: "danger",
};

const POLL_MS = 3_000;

export function StatusChip({ status }: { status: string }) {
  return <Chip tone={STATUS_TONE[status] ?? "neutral"}>{status}</Chip>;
}

export function Section({
  title,
  children,
  aside,
}: {
  title: string;
  children: React.ReactNode;
  aside?: React.ReactNode;
}) {
  return (
    <section className="flex flex-col gap-2 border-b border-border pb-4 last:border-b-0">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-text">{title}</h3>
        {aside}
      </div>
      {children}
    </section>
  );
}

export function Problem({ message }: { message: string | null }) {
  if (message === null) return null;
  return (
    <p role="alert" className="text-sm text-danger">
      {message}
    </p>
  );
}

export function LogView({ lines, label }: { lines: readonly LogLine[]; label: string }) {
  return (
    <pre
      aria-label={label}
      className="max-h-64 overflow-auto rounded-md border border-border bg-surface-2 p-2 font-mono text-2xs leading-relaxed text-text-muted"
    >
      {lines.length === 0
        ? DEPLOY_PANEL_COPY.noLogs
        : lines.map((line, index) => (
            <span
              key={`${String(index)}-${line.text.slice(0, 16)}`}
              className={cn(
                "block whitespace-pre-wrap break-all",
                line.stream === "stderr" && "text-danger",
              )}
            >
              {line.text}
            </span>
          ))}
    </pre>
  );
}

export function CopyButton({ value }: { value: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      className={cn(actionButton, "h-7 px-2")}
      aria-label={`${DEPLOY_PANEL_COPY.copy} ${value}`}
      onClick={() => {
        void navigator.clipboard.writeText(value).then(() => {
          setCopied(true);
          setTimeout(() => {
            setCopied(false);
          }, 1_500);
        });
      }}
    >
      {copied ? (
        <Check aria-hidden className="size-3.5" />
      ) : (
        <Copy aria-hidden className="size-3.5" />
      )}
      <span className="sr-only sm:not-sr-only">
        {copied ? DEPLOY_PANEL_COPY.copied : DEPLOY_PANEL_COPY.copy}
      </span>
    </button>
  );
}

function usePoll(active: boolean, task: () => void) {
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(task, POLL_MS);
    return () => {
      clearInterval(timer);
    };
  }, [active, task]);
}

function PreviewSection({ tier, projectId }: { tier: HostingTier; projectId: string }) {
  const [state, setState] = useState<PreviewState | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => {
    void hostingClient.preview(tier, projectId).then((result) => {
      if (result.ok) setState(result.data);
      else setError(result.message);
    });
  }, [tier, projectId]);
  useEffect(load, [load]);
  const status = state?.preview?.status ?? null;
  const previewUrl = state?.preview?.url ?? null;
  const previewError = state?.preview?.error ?? null;
  const expiresAt = state?.preview?.expiresAt ?? null;
  usePoll(status === "starting" || status === "running", load);
  const live = status === "starting" || status === "running";
  return (
    <Section
      title={DEPLOY_PANEL_COPY.preview}
      aside={status === null ? null : <StatusChip status={status} />}
    >
      <p className="text-2xs text-text-subtle">{HOSTING_COPY.previewLimits}</p>
      {previewUrl !== null && status === "running" ? (
        <p className="text-sm">
          <a
            href={previewUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 text-text underline underline-offset-4"
          >
            {DEPLOY_PANEL_COPY.openPreview} <ExternalLink aria-hidden className="size-3.5" />
          </a>{" "}
          <span className="text-2xs text-text-subtle">
            {HOSTING_COPY.previewPublic} Stops at{" "}
            {expiresAt === null ? null : new Date(expiresAt).toLocaleTimeString()}.
          </span>
        </p>
      ) : null}
      {previewError !== null && status === "failed" ? <Problem message={previewError} /> : null}
      <Problem message={error} />
      <div className="flex flex-wrap gap-2">
        {live ? (
          <button
            type="button"
            className={actionButton}
            disabled={busy}
            onClick={() => {
              setBusy(true);
              void hostingClient.stopPreview(tier, projectId).then((result) => {
                setBusy(false);
                if (result.ok) setState(result.data);
                else setError(result.message);
              });
            }}
          >
            {DEPLOY_PANEL_COPY.stopPreview}
          </button>
        ) : (
          <button
            type="button"
            className={primaryButton}
            disabled={busy}
            onClick={() => {
              setBusy(true);
              setError(null);
              void hostingClient.startPreview(tier, projectId).then((result) => {
                setBusy(false);
                if (result.ok) setState(result.data);
                else setError(result.message);
              });
            }}
          >
            {DEPLOY_PANEL_COPY.startPreview}
          </button>
        )}
      </div>
      {state === null || state.logs.length === 0 ? null : (
        <LogView lines={state.logs} label={DEPLOY_PANEL_COPY.logs} />
      )}
    </Section>
  );
}

function DeployLogs({
  tier,
  projectId,
  deploy,
}: {
  tier: HostingTier;
  projectId: string;
  deploy: DeployRecord;
}) {
  const [kind, setKind] = useState<"build" | "runtime">("build");
  const [lines, setLines] = useState<LogLine[]>([]);
  const [current, setCurrent] = useState(deploy);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => {
    if (kind === "build")
      void hostingClient.detail(tier, projectId, deploy.id).then((result) => {
        if (!result.ok) {
          setError(result.message);
          return;
        }
        setCurrent(result.data.deploy);
        setLines(result.data.logs);
      });
    else
      void hostingClient.runtimeLogs(tier, projectId, deploy.id).then((result) => {
        if (result.ok) setLines(result.data.logs);
        else setError(result.message);
      });
  }, [kind, tier, projectId, deploy.id]);
  useEffect(load, [load]);
  usePoll(kind === "build" && isActiveDeploy(current), load);
  return (
    <div className="flex flex-col gap-2">
      <div role="tablist" aria-label={DEPLOY_PANEL_COPY.logs} className="flex gap-1">
        {(["build", "runtime"] as const).map((entry) => (
          <button
            key={entry}
            type="button"
            role="tab"
            aria-selected={kind === entry}
            className={cn(
              actionButton,
              "h-7 px-2 text-xs",
              kind === entry && "border-border-strong bg-surface-2",
            )}
            onClick={() => {
              setLines([]);
              setKind(entry);
            }}
          >
            {entry === "build" ? DEPLOY_PANEL_COPY.buildLogs : DEPLOY_PANEL_COPY.runtimeLogs}
          </button>
        ))}
        {kind === "runtime" ? (
          <button type="button" className={cn(actionButton, "h-7 px-2 text-xs")} onClick={load}>
            {DEPLOY_PANEL_COPY.recheck}
          </button>
        ) : null}
      </div>
      {kind === "runtime" ? (
        <p className="text-2xs text-text-subtle">{HOSTING_COPY.runtimeLogs}</p>
      ) : null}
      <Problem message={error} />
      <LogView
        lines={lines}
        label={kind === "build" ? DEPLOY_PANEL_COPY.buildLogs : DEPLOY_PANEL_COPY.runtimeLogs}
      />
    </div>
  );
}

function DomainRow({
  domain,
  onAction,
  busy,
}: {
  domain: DomainView;
  onAction: (action: "verify" | "remove") => void;
  busy: boolean;
}) {
  return (
    <li className="flex flex-col gap-2 rounded-md border border-border p-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="min-w-0 truncate font-mono text-sm text-text">{domain.name}</span>
        <StatusChip status={domain.status} />
      </div>
      {domain.records.length === 0 ? null : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[28rem] text-left text-2xs">
            <thead className="text-text-subtle">
              <tr>
                <th className="py-1 pr-2 font-medium">Type</th>
                <th className="py-1 pr-2 font-medium">Name</th>
                <th className="py-1 pr-2 font-medium">Value</th>
                <th className="py-1 font-medium">
                  <span className="sr-only">{DEPLOY_PANEL_COPY.copy}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {domain.records.map((record) => (
                <tr
                  key={`${record.type}-${record.name}-${record.value}`}
                  className="border-t border-border align-middle"
                >
                  <td className="py-1 pr-2 font-mono text-text">{record.type}</td>
                  <td className="py-1 pr-2 font-mono break-all text-text">{record.name}</td>
                  <td className="py-1 pr-2 font-mono break-all text-text">{record.value}</td>
                  <td className="py-1">
                    <CopyButton value={record.value} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className={cn(actionButton, "h-7 px-2 text-xs")}
          disabled={busy}
          onClick={() => {
            onAction("verify");
          }}
        >
          {domain.verified ? DEPLOY_PANEL_COPY.recheck : DEPLOY_PANEL_COPY.verify}
        </button>
        <button
          type="button"
          className={cn(actionButton, "h-7 px-2 text-xs")}
          disabled={busy}
          onClick={() => {
            onAction("remove");
          }}
        >
          {DEPLOY_PANEL_COPY.remove}
        </button>
      </div>
    </li>
  );
}

export interface DomainOps {
  list: () => Promise<HostingResult<DomainList>>;
  add: (name: string) => Promise<HostingResult<DomainList>>;
  verify: (name: string) => Promise<HostingResult<DomainList>>;
  remove: (name: string) => Promise<HostingResult<DomainList>>;
}

function ownDomainOps(tier: HostingTier, projectId: string): DomainOps {
  return {
    list: () => hostingClient.domains(tier, projectId),
    add: (name) => hostingClient.addDomain(tier, projectId, name),
    verify: (name) => hostingClient.verifyDomain(tier, projectId, name),
    remove: (name) => hostingClient.removeDomain(tier, projectId, name),
  };
}

export function DomainsSection({
  tier,
  projectId,
  linked,
  ops,
}: {
  tier: HostingTier;
  projectId: string;
  linked: boolean;
  ops?: DomainOps;
}) {
  const id = useId();
  const [domainOps] = useState(() => ops ?? ownDomainOps(tier, projectId));
  const [list, setList] = useState<DomainList | null>(null);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const apply = useCallback((result: HostingResult<DomainList>) => {
    setBusy(false);
    if (result.ok) {
      setList(result.data);
      setError(null);
    } else setError(result.message);
  }, []);
  useEffect(() => {
    if (linked) void domainOps.list().then(apply);
  }, [linked, domainOps, apply]);
  const defaultUrl = list?.defaultUrl ?? null;
  if (!linked)
    return (
      <Section title={DEPLOY_PANEL_COPY.domains}>
        <p className="text-sm text-text-muted">{DEPLOY_PANEL_COPY.deployFirst}</p>
      </Section>
    );
  return (
    <Section title={DEPLOY_PANEL_COPY.domains}>
      {defaultUrl === null ? null : (
        <p className="text-sm text-text-muted">
          {DEPLOY_PANEL_COPY.defaultUrl}:{" "}
          <a
            href={defaultUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="font-mono text-text underline underline-offset-4"
          >
            {defaultUrl.replace(/^https:\/\//, "")}
          </a>
        </p>
      )}
      <form
        className="flex flex-col gap-2 sm:flex-row sm:items-end"
        onSubmit={(event) => {
          event.preventDefault();
          if (name.trim() === "" || busy) return;
          setBusy(true);
          void domainOps.add(name.trim()).then((result) => {
            if (result.ok) setName("");
            apply(result);
          });
        }}
      >
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <label htmlFor={id} className="text-xs text-text-muted">
            {DEPLOY_PANEL_COPY.domainLabel}
          </label>
          <input
            id={id}
            value={name}
            placeholder="shop.example.com"
            onChange={(event) => {
              setName(event.target.value);
            }}
            className="h-8 w-full min-w-0 rounded-md border border-border bg-surface px-2 font-mono text-sm text-text focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          />
        </div>
        <button type="submit" className={actionButton} disabled={busy || name.trim() === ""}>
          {DEPLOY_PANEL_COPY.addDomain}
        </button>
      </form>
      <Problem message={error} />
      {list === null ? null : list.domains.length === 0 ? (
        <p className="text-sm text-text-muted">{DEPLOY_PANEL_COPY.noDomains}</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {list.domains.map((domain) => (
            <DomainRow
              key={domain.name}
              domain={domain}
              busy={busy}
              onAction={(action) => {
                setBusy(true);
                void (
                  action === "verify"
                    ? domainOps.verify(domain.name)
                    : domainOps.remove(domain.name)
                ).then(apply);
              }}
            />
          ))}
        </ul>
      )}
    </Section>
  );
}

function HistorySection({
  tier,
  projectId,
  deploys,
  onChanged,
}: {
  tier: HostingTier;
  projectId: string;
  deploys: readonly DeployRecord[];
  onChanged: () => void;
}) {
  const [open, setOpen] = useState<string | null>(deploys[0]?.id ?? null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const liveId = deploys.find((deploy) => deploy.status === "ready")?.deploymentId ?? null;
  const act = (action: "redeploy" | "rollback", deploy: DeployRecord) => {
    setBusy(true);
    setError(null);
    void (
      action === "redeploy"
        ? hostingClient.redeploy(tier, projectId, deploy.id)
        : hostingClient.rollback(tier, projectId, deploy.id)
    ).then((result) => {
      setBusy(false);
      if (!result.ok) setError(result.message);
      else {
        if (result.data.deploy !== null) setOpen(result.data.deploy.id);
        onChanged();
      }
    });
  };
  const selected = deploys.find((deploy) => deploy.id === open) ?? null;
  return (
    <Section title={DEPLOY_PANEL_COPY.history}>
      <Problem message={error} />
      {deploys.length === 0 ? (
        <p className="text-sm text-text-muted">{DEPLOY_PANEL_COPY.noHistory}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[30rem] text-left text-xs">
            <thead className="text-text-subtle">
              <tr>
                <th className="py-1 pr-2 font-medium">Version</th>
                <th className="py-1 pr-2 font-medium">Status</th>
                <th className="py-1 pr-2 font-medium">Address</th>
                <th className="py-1 pr-2 font-medium">When</th>
                <th className="py-1 font-medium">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {deploys.map((deploy) => (
                <tr
                  key={deploy.id}
                  className={cn(
                    "border-t border-border align-top",
                    open === deploy.id && "bg-surface-2",
                  )}
                >
                  <td className="py-1.5 pr-2 tabular text-text">
                    v{deploy.versionNumber}
                    <span className="block text-2xs text-text-subtle">{deploy.trigger}</span>
                  </td>
                  <td className="py-1.5 pr-2">
                    <StatusChip status={deploy.status} />
                    {deploy.error === null ? null : (
                      <span className="mt-1 block max-w-[16rem] text-2xs text-danger">
                        {deploy.error}
                      </span>
                    )}
                  </td>
                  <td className="py-1.5 pr-2">
                    {deploy.url === null ? (
                      <span className="text-text-subtle">–</span>
                    ) : (
                      <a
                        href={deploy.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="font-mono break-all text-text underline underline-offset-4"
                      >
                        {deploy.url.replace(/^https:\/\//, "")}
                      </a>
                    )}
                  </td>
                  <td className="py-1.5 pr-2 whitespace-nowrap text-text-muted">
                    {new Date(deploy.createdAt).toLocaleString()}
                  </td>
                  <td className="py-1.5">
                    <div className="flex flex-wrap gap-1">
                      <button
                        type="button"
                        className={cn(actionButton, "h-7 px-2 text-xs")}
                        onClick={() => {
                          setOpen(deploy.id);
                        }}
                      >
                        {DEPLOY_PANEL_COPY.logs}
                      </button>
                      {deploy.deploymentId === null ? null : (
                        <button
                          type="button"
                          className={cn(actionButton, "h-7 px-2 text-xs")}
                          disabled={busy}
                          onClick={() => {
                            act("redeploy", deploy);
                          }}
                        >
                          {DEPLOY_PANEL_COPY.redeploy}
                        </button>
                      )}
                      {deploy.status === "ready" && deploy.deploymentId !== liveId ? (
                        <button
                          type="button"
                          className={cn(actionButton, "h-7 px-2 text-xs")}
                          disabled={busy}
                          onClick={() => {
                            act("rollback", deploy);
                          }}
                        >
                          {DEPLOY_PANEL_COPY.rollback}
                        </button>
                      ) : null}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {deploys.some((deploy) => deploy.status === "ready") ? (
        <p className="text-2xs text-text-subtle">{HOSTING_COPY.rollbackNote}</p>
      ) : null}
      {selected === null ? null : (
        <DeployLogs key={selected.id} tier={tier} projectId={projectId} deploy={selected} />
      )}
    </Section>
  );
}

function AdvancedHosting({ open, children }: { open: boolean; children: React.ReactNode }) {
  return (
    <details className="group flex flex-col gap-4" open={open}>
      <summary className="cursor-pointer text-sm font-semibold text-text">
        {DEPLOY_PANEL_COPY.advanced}
      </summary>
      <div className="mt-3 flex flex-col gap-4">{children}</div>
    </details>
  );
}

export function DeployPanel({
  tier,
  projectId,
  hostedApps = false,
}: {
  tier: HostingTier;
  projectId: string;
  hostedApps?: boolean;
}) {
  const [state, setState] = useState<ProjectHosting | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => {
    void hostingClient.state(tier, projectId).then((result) => {
      if (result.ok) {
        setState(result.data);
        setError(null);
      } else setError(result.message);
    });
  }, [tier, projectId]);
  useEffect(load, [load]);
  usePoll(state?.deploys.some(isActiveDeploy) === true, load);
  if (state === null)
    return error === null ? (
      <p className="text-sm text-text-muted">{DEPLOY_PANEL_COPY.loading}</p>
    ) : (
      <Problem message={error} />
    );
  if (!state.deployable)
    return <p className="max-w-prose text-sm text-text-muted">{HOSTING_COPY.notDeployable}</p>;
  const head = state.head;
  const linked = state.target !== null && state.target.providerProjectId !== null;
  return (
    <div className="flex flex-col gap-4">
      {hostedApps ? <HostPanel tier={tier} projectId={projectId} /> : null}
      {state.previewKind === "sandbox" ? (
        <PreviewSection tier={tier} projectId={projectId} />
      ) : (
        <Section title={DEPLOY_PANEL_COPY.preview}>
          <p className="text-sm text-text-muted">{DEPLOY_PANEL_COPY.previewInPlace}</p>
        </Section>
      )}
      <AdvancedHosting open={!hostedApps || state.connection !== null}>
        <Section title={DEPLOY_PANEL_COPY.hosting}>
          {state.connection === null ? (
            <>
              <p className="max-w-prose text-sm text-text-muted">{HOSTING_COPY.notConnected}</p>
              <ConnectVercelForm onConnected={load} />
            </>
          ) : (
            <ConnectedAccount connection={state.connection} onDisconnected={load} />
          )}
        </Section>
        {state.connection === null ? null : (
          <>
            <Section
              title={DEPLOY_PANEL_COPY.deploy}
              aside={
                <label className="inline-flex items-center gap-2 text-sm text-text">
                  <input
                    type="checkbox"
                    role="switch"
                    checked={state.target?.autoDeploy === true}
                    disabled={busy}
                    className="size-4 accent-[var(--color-accent)]"
                    onChange={(event) => {
                      setBusy(true);
                      void hostingClient
                        .setAutoDeploy(tier, projectId, event.target.checked)
                        .then((result) => {
                          setBusy(false);
                          if (result.ok) setState(result.data);
                          else setError(result.message);
                        });
                    }}
                  />
                  {DEPLOY_PANEL_COPY.autoDeploy}
                </label>
              }
            >
              <p className="text-2xs text-text-subtle">{HOSTING_COPY.autoDeploy}</p>
              {head === null ? (
                <p className="text-sm text-text-muted">{DEPLOY_PANEL_COPY.noHead}</p>
              ) : !head.approved ? (
                <p className="text-sm text-text-muted">{DEPLOY_PANEL_COPY.notApproved}</p>
              ) : null}
              <button
                type="button"
                className={cn(primaryButton, "self-start")}
                disabled={busy || !(head?.approved ?? false)}
                onClick={() => {
                  if (head === null) return;
                  setBusy(true);
                  setError(null);
                  void hostingClient.deploy(tier, projectId, head.id).then((result) => {
                    setBusy(false);
                    if (!result.ok) setError(result.message);
                    load();
                  });
                }}
              >
                {busy
                  ? DEPLOY_PANEL_COPY.deploying
                  : DEPLOY_PANEL_COPY.deployVersion(head?.number ?? 0)}
              </button>
              <Problem message={error} />
              <div className="flex flex-col gap-1">
                <h4 className="text-xs font-medium text-text-muted">{DEPLOY_PANEL_COPY.env}</h4>
                {state.envNames.length === 0 ? (
                  <p className="text-2xs text-text-subtle">{DEPLOY_PANEL_COPY.noEnv}</p>
                ) : (
                  <ul className="flex flex-wrap gap-1">
                    {state.envNames.map((name) => (
                      <li key={name}>
                        <Chip>{name}</Chip>
                      </li>
                    ))}
                  </ul>
                )}
                <p className="text-2xs text-text-subtle">{HOSTING_COPY.envNote}</p>
              </div>
            </Section>
            <HistorySection
              tier={tier}
              projectId={projectId}
              deploys={state.deploys}
              onChanged={load}
            />
            <DomainsSection tier={tier} projectId={projectId} linked={linked} />
          </>
        )}
      </AdvancedHosting>
    </div>
  );
}

export function autoDeployNotes(
  deploys: readonly DeployRecord[],
): { id: string; text: string; url: string | null }[] {
  return deploys
    .filter((deploy) => deploy.trigger === "auto")
    .map((deploy) => ({
      id: deploy.id,
      url: deploy.status === "ready" ? deploy.url : null,
      text:
        deploy.status === "ready"
          ? `Version ${String(deploy.versionNumber)} was deployed automatically and is live.`
          : deploy.status === "failed"
            ? `The automatic deploy of version ${String(deploy.versionNumber)} failed: ${deploy.error ?? "read the build log in the Deploy tab."}`
            : deploy.status === "canceled"
              ? `The automatic deploy of version ${String(deploy.versionNumber)} was canceled.`
              : `Version ${String(deploy.versionNumber)} is deploying automatically.`,
    }));
}
