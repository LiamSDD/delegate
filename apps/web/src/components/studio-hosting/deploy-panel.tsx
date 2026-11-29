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
import { Check, ChevronRight, Copy, ExternalLink } from "lucide-react";
import { useCallback, useEffect, useId, useState } from "react";

import { RETENTION_COPY, retentionDate } from "@/components/studio/database-panel";
import { StudioNotice } from "@/components/studio/notice";
import { EmptyState } from "@/components/ui/page";
import { hostingClient, isActiveDeploy, type HostingResult } from "@/lib/studio/hosting-client";
import { cn } from "@/lib/utils";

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
  retention:
    "A deploy to your own Vercel keeps running after that, but its Data API calls stop, so download the data first.",
  dataEnvTitle: "No data key for this deploy",
  dataEnvMissing:
    "This project has tables, app users or files, but DELEGATE_DATA_KEY and DELEGATE_DATA_URL are not saved for deploys. The deployed app stops with “DELEGATE_DATA_URL and DELEGATE_DATA_KEY are not set” instead of keeping data. Open Database, create a data key with “Also save as DELEGATE_DATA_KEY” on, then deploy.",
} as const;

const STATUS_BADGE: Record<string, string> = {
  uploading: "badge-accent",
  building: "badge-accent",
  starting: "badge-accent",
  ready: "badge-success",
  running: "badge-success",
  valid: "badge-success",
  failed: "badge-danger",
  misconfigured: "badge-warning",
  pending: "badge-warning",
  canceled: "",
  stopped: "",
  live: "badge-success",
  deploying: "badge-accent",
  suspended: "badge-danger",
  claimed: "",
  blocked: "badge-danger",
};

const BUSY_STATUSES = new Set(["uploading", "building", "starting", "deploying", "pending"]);

const POLL_MS = 3_000;

export function StatusChip({ status }: { status: string }) {
  return (
    <span className={cn("badge", STATUS_BADGE[status])}>
      <span
        aria-hidden="true"
        className={cn(
          "size-1.5 shrink-0 rounded-full bg-current",
          BUSY_STATUSES.has(status) && "motion-safe:animate-pulse",
        )}
      />
      {status}
    </span>
  );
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
  const id = useId();
  return (
    <section
      aria-labelledby={id}
      className="@container card flex min-w-0 flex-col gap-3 p-4 @lg:gap-4 @lg:p-5"
    >
      <div className="flex min-h-6 min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <h3 id={id} className="title-card">
          {title}
        </h3>
        {aside}
      </div>
      {children}
    </section>
  );
}

export function Problem({ message }: { message: string | null }) {
  if (message === null) return null;
  return (
    <p
      role="alert"
      className="animate-fade-in rounded-lg border border-danger/30 bg-danger-soft px-3 py-2 text-sm break-words text-danger"
    >
      {message}
    </p>
  );
}

export function CodeLine({ children, copy }: { children: React.ReactNode; copy?: string }) {
  return (
    <div className="flex h-9 min-w-0 items-center gap-2 rounded-md border border-border bg-surface-2 pr-1 pl-3">
      <div className="min-w-0 flex-1 truncate font-mono text-xs text-text">{children}</div>
      {copy === undefined ? null : <CopyButton value={copy} />}
    </div>
  );
}

export function PanelSkeleton({ label }: { label: string }) {
  return (
    <div aria-busy="true" className="flex min-w-0 flex-col gap-4">
      <p className="sr-only">{label}</p>
      {[0, 1].map((block) => (
        <div key={block} className="card flex flex-col gap-3 p-4">
          <div className="flex items-center justify-between gap-3">
            <div className="skeleton h-4 w-28" />
            <div className="skeleton h-5 w-14" />
          </div>
          <div className="skeleton h-3.5 w-4/5" />
          <div className="skeleton h-8 w-36 rounded-md" />
        </div>
      ))}
    </div>
  );
}

export function LogView({ lines, label }: { lines: readonly LogLine[]; label: string }) {
  return (
    <pre aria-label={label} className="code-block max-h-64 overflow-auto text-text-muted">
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
      className="btn btn-ghost btn-xs"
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
      {copied ? <Check aria-hidden /> : <Copy aria-hidden />}
      <span className="sr-only @xs:not-sr-only">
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
      <p className="field-hint text-pretty">{HOSTING_COPY.previewLimits}</p>
      {previewUrl !== null && status === "running" ? (
        <div className="flex min-w-0 animate-fade-in flex-col gap-1.5 rounded-lg border border-border px-3 py-2.5">
          <a
            href={previewUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="link inline-flex items-center gap-1.5 self-start text-sm font-medium"
          >
            {DEPLOY_PANEL_COPY.openPreview}
            <ExternalLink className="size-3.5" aria-hidden="true" />
          </a>
          <p className="field-hint text-pretty">
            {HOSTING_COPY.previewPublic} Stops at{" "}
            {expiresAt === null ? null : new Date(expiresAt).toLocaleTimeString()}.
          </p>
        </div>
      ) : null}
      {previewError !== null && status === "failed" ? <Problem message={previewError} /> : null}
      <Problem message={error} />
      <div className="flex flex-wrap gap-2">
        {live ? (
          <button
            type="button"
            className="btn btn-secondary btn-sm"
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
            className="btn btn-secondary btn-sm"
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
    <div className="flex min-w-0 animate-fade-in flex-col gap-2">
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
        <div role="tablist" aria-label={DEPLOY_PANEL_COPY.logs} className="segmented">
          {(["build", "runtime"] as const).map((entry) => (
            <button
              key={entry}
              type="button"
              role="tab"
              aria-selected={kind === entry}
              className="tab h-7 px-2.5 text-xs"
              onClick={() => {
                setLines([]);
                setKind(entry);
              }}
            >
              {entry === "build" ? DEPLOY_PANEL_COPY.buildLogs : DEPLOY_PANEL_COPY.runtimeLogs}
            </button>
          ))}
        </div>
        <span className="min-w-0 truncate text-xs text-text-subtle tabular">
          v{current.versionNumber}
        </span>
        {kind === "runtime" ? (
          <button type="button" className="btn btn-ghost btn-xs ml-auto" onClick={load}>
            {DEPLOY_PANEL_COPY.recheck}
          </button>
        ) : null}
      </div>
      {kind === "runtime" ? (
        <p className="field-hint text-pretty">{HOSTING_COPY.runtimeLogs}</p>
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
    <li className="flex min-w-0 flex-col gap-3 px-3 py-3">
      <div className="flex min-w-0 items-center justify-between gap-2">
        <span className="min-w-0 truncate font-mono text-xs text-text">{domain.name}</span>
        <StatusChip status={domain.status} />
      </div>
      {domain.records.length === 0 ? null : (
        <div className="table-wrap overflow-x-auto shadow-none">
          <table className="table-ui">
            <thead>
              <tr>
                <th>Type</th>
                <th>Name</th>
                <th>Value</th>
                <th>
                  <span className="sr-only">{DEPLOY_PANEL_COPY.copy}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {domain.records.map((record) => (
                <tr
                  key={`${record.type}-${record.name}-${record.value}`}
                  className="font-mono text-xs text-text"
                >
                  <td className="py-1.5 align-middle whitespace-nowrap">{record.type}</td>
                  <td className="py-1.5 align-middle break-all">{record.name}</td>
                  <td className="py-1.5 align-middle break-all">{record.value}</td>
                  <td className="w-0 py-1 pr-1 pl-0 align-middle">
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
          className="btn btn-secondary btn-xs"
          disabled={busy}
          onClick={() => {
            onAction("verify");
          }}
        >
          {domain.verified ? DEPLOY_PANEL_COPY.recheck : DEPLOY_PANEL_COPY.verify}
        </button>
        <button
          type="button"
          className="btn btn-danger-ghost btn-xs"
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
        <p className="text-sm text-text-muted text-pretty">{DEPLOY_PANEL_COPY.deployFirst}</p>
      </Section>
    );
  return (
    <Section
      title={DEPLOY_PANEL_COPY.domains}
      aside={
        list === null || list.domains.length === 0 ? null : (
          <span className="badge tabular">{list.domains.length}</span>
        )
      }
    >
      {defaultUrl === null ? null : (
        <div className="flex min-w-0 flex-col gap-1.5">
          <p className="text-xs text-text-subtle">{DEPLOY_PANEL_COPY.defaultUrl}</p>
          <CodeLine copy={defaultUrl}>
            <a
              href={defaultUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="underline-offset-4 hover:underline"
            >
              {defaultUrl.replace(/^https:\/\//, "")}
            </a>
          </CodeLine>
        </div>
      )}
      <form
        className="flex min-w-0 flex-col gap-2 @md:flex-row @md:items-end"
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
        <div className="flex min-w-0 flex-1 flex-col gap-1.5">
          <label htmlFor={id} className="field-label">
            {DEPLOY_PANEL_COPY.domainLabel}
          </label>
          <input
            id={id}
            value={name}
            placeholder="shop.example.com"
            onChange={(event) => {
              setName(event.target.value);
            }}
            className="field font-mono"
          />
        </div>
        <button
          type="submit"
          className="btn btn-secondary self-start @md:self-auto"
          disabled={busy || name.trim() === ""}
        >
          {DEPLOY_PANEL_COPY.addDomain}
        </button>
      </form>
      <Problem message={error} />
      {list === null ? null : list.domains.length === 0 ? (
        <EmptyState title={DEPLOY_PANEL_COPY.noDomains} className="py-6" />
      ) : (
        <ul className="stagger flex min-w-0 flex-col divide-y divide-border rounded-lg border border-border">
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
    <Section
      title={DEPLOY_PANEL_COPY.history}
      aside={deploys.length === 0 ? null : <span className="badge tabular">{deploys.length}</span>}
    >
      <Problem message={error} />
      {deploys.length === 0 ? (
        <EmptyState title={DEPLOY_PANEL_COPY.noHistory} className="py-6" />
      ) : (
        <ul
          aria-label={DEPLOY_PANEL_COPY.history}
          className="stagger flex min-w-0 flex-col divide-y divide-border overflow-hidden rounded-lg border border-border"
        >
          {deploys.map((deploy) => (
            <li
              key={deploy.id}
              className={cn(
                "flex min-w-0 flex-col gap-2 px-3 py-2.5 transition-colors @lg:flex-row @lg:items-center @lg:gap-3",
                open === deploy.id && "bg-surface-2",
              )}
            >
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                  <span className="text-sm font-medium text-text tabular">
                    v{deploy.versionNumber}
                  </span>
                  <StatusChip status={deploy.status} />
                  <span className="text-xs text-text-subtle tabular">
                    {deploy.trigger} · {new Date(deploy.createdAt).toLocaleString()}
                  </span>
                </div>
                {deploy.url === null ? null : (
                  <a
                    href={deploy.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="min-w-0 truncate font-mono text-xs text-text-muted underline-offset-4 hover:text-text hover:underline"
                  >
                    {deploy.url.replace(/^https:\/\//, "")}
                  </a>
                )}
                {deploy.error === null ? null : (
                  <span className="text-xs break-words text-danger">{deploy.error}</span>
                )}
              </div>
              <div className="flex shrink-0 flex-wrap gap-1">
                <button
                  type="button"
                  className="btn btn-ghost btn-xs"
                  aria-pressed={open === deploy.id}
                  onClick={() => {
                    setOpen(deploy.id);
                  }}
                >
                  {DEPLOY_PANEL_COPY.logs}
                </button>
                {deploy.deploymentId === null ? null : (
                  <button
                    type="button"
                    className="btn btn-secondary btn-xs"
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
                    className="btn btn-secondary btn-xs"
                    disabled={busy}
                    onClick={() => {
                      act("rollback", deploy);
                    }}
                  >
                    {DEPLOY_PANEL_COPY.rollback}
                  </button>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      )}
      {deploys.some((deploy) => deploy.status === "ready") ? (
        <p className="field-hint text-pretty">{HOSTING_COPY.rollbackNote}</p>
      ) : null}
      {selected === null ? null : (
        <DeployLogs key={selected.id} tier={tier} projectId={projectId} deploy={selected} />
      )}
    </Section>
  );
}

function AdvancedHosting({ open, children }: { open: boolean; children: React.ReactNode }) {
  return (
    <details className="group min-w-0" open={open}>
      <summary className="flex cursor-pointer list-none items-center gap-2 rounded-md py-1 text-sm font-medium text-text-muted transition-colors hover:text-text [&::-webkit-details-marker]:hidden">
        <ChevronRight
          className="size-4 shrink-0 transition-transform group-open:rotate-90"
          aria-hidden="true"
        />
        {DEPLOY_PANEL_COPY.advanced}
      </summary>
      <div className="mt-3 flex min-w-0 animate-fade-in flex-col gap-4">{children}</div>
    </details>
  );
}

function EnvList({ names }: { names: readonly string[] }) {
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <div className="flex items-center justify-between gap-2">
        <h4 className="text-xs font-medium text-text">{DEPLOY_PANEL_COPY.env}</h4>
        {names.length === 0 ? null : <span className="badge tabular">{names.length}</span>}
      </div>
      {names.length === 0 ? (
        <p className="text-xs text-text-subtle">{DEPLOY_PANEL_COPY.noEnv}</p>
      ) : (
        <dl className="flex min-w-0 flex-col divide-y divide-border rounded-lg border border-border font-mono text-xs">
          {names.map((name) => (
            <div key={name} className="flex min-w-0 items-center justify-between gap-3 px-3 py-2">
              <dt className="min-w-0 break-all text-text">{name}</dt>
              <dd className="shrink-0 text-text-subtle">
                <span aria-hidden="true">••••••••</span>
                <span className="sr-only">value hidden</span>
              </dd>
            </div>
          ))}
        </dl>
      )}
      <p className="field-hint text-pretty">{HOSTING_COPY.envNote}</p>
    </div>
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
      <PanelSkeleton label={DEPLOY_PANEL_COPY.loading} />
    ) : (
      <Problem message={error} />
    );
  if (!state.deployable)
    return (
      <div className="card-muted px-4 py-3">
        <p className="text-sm text-text-muted text-pretty">{HOSTING_COPY.notDeployable}</p>
      </div>
    );
  const head = state.head;
  const linked = state.target !== null && state.target.providerProjectId !== null;
  return (
    <div className="@container stagger flex min-w-0 flex-col gap-4">
      {hostedApps ? <HostPanel tier={tier} projectId={projectId} /> : null}
      {state.previewKind === "sandbox" ? (
        <PreviewSection tier={tier} projectId={projectId} />
      ) : (
        <Section title={DEPLOY_PANEL_COPY.preview}>
          <p className="text-sm text-text-muted text-pretty">{DEPLOY_PANEL_COPY.previewInPlace}</p>
        </Section>
      )}
      <AdvancedHosting open={!hostedApps || state.connection !== null}>
        <Section title={DEPLOY_PANEL_COPY.hosting}>
          {state.connection === null ? (
            <>
              <p className="text-sm text-text-muted text-pretty">{HOSTING_COPY.notConnected}</p>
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
                <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-text">
                  <input
                    type="checkbox"
                    role="switch"
                    checked={state.target?.autoDeploy === true}
                    disabled={busy}
                    className="relative h-5 w-9 shrink-0 cursor-pointer appearance-none rounded-full bg-surface-3 shadow-[inset_0_0_0_1px_var(--border-strong)] transition-colors before:absolute before:top-0.5 before:left-0.5 before:size-4 before:rounded-full before:bg-surface before:shadow-xs before:transition-transform checked:bg-ink checked:shadow-none checked:before:translate-x-4 disabled:cursor-not-allowed disabled:opacity-50"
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
              <p className="field-hint text-pretty">{HOSTING_COPY.autoDeploy}</p>
              {state.expiresAt === null ? null : (
                <p className="text-xs text-text-muted text-pretty">
                  {RETENTION_COPY.title(retentionDate(state.expiresAt))}.{" "}
                  {DEPLOY_PANEL_COPY.retention}
                </p>
              )}
              {state.dataEnvMissing ? (
                <StudioNotice
                  role="status"
                  tone="warning"
                  compact
                  title={DEPLOY_PANEL_COPY.dataEnvTitle}
                >
                  {DEPLOY_PANEL_COPY.dataEnvMissing}
                </StudioNotice>
              ) : null}
              {head === null ? (
                <p className="text-sm text-text-muted">{DEPLOY_PANEL_COPY.noHead}</p>
              ) : !head.approved ? (
                <p className="text-sm text-text-muted text-pretty">
                  {DEPLOY_PANEL_COPY.notApproved}
                </p>
              ) : null}
              <button
                type="button"
                className="btn btn-primary btn-sm self-start"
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
              <div className="border-t border-border pt-3">
                <EnvList names={state.envNames} />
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
