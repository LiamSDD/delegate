"use client";

import {
  HOSTED_APP_COPY,
  type HostedAppState,
  type HostedClaim,
  type HostedDeploy,
  type HostingTier,
} from "@delegate/studio";
import { ChevronRight, ExternalLink } from "lucide-react";
import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from "react";

import { hostedClient, isHostedBusy } from "@/lib/studio/hosted-client";

import {
  CodeLine,
  DomainsSection,
  LogView,
  Problem,
  Section,
  StatusChip,
  type DomainOps,
} from "./deploy-panel";

export const HOST_PANEL_COPY = {
  title: "Hosting",
  host: HOSTED_APP_COPY.button,
  hosting: "Hosting…",
  redeploy: (number: number) => `Redeploy version ${String(number)}`,
  deployHead: (number: number) => `Deploy version ${String(number)}`,
  headBlocked: (head: number, live: number | null) =>
    live === null
      ? `Version ${String(head)} did not pass its checks, so it cannot be hosted.`
      : `Version ${String(head)} did not pass its checks, so it cannot be hosted. The app stays on version ${String(live)}.`,
  rollback: "Roll back to this",
  rollbackConfirm: (number: number) =>
    `Put version ${String(number)} back online at this address? It is built and checked again first.`,
  rollbackNow: (number: number) => `Roll back to version ${String(number)}`,
  confirmTitle: "Put this project online?",
  confirmBody: (number: number) =>
    `Version ${String(number)} goes to a permanent public address. Anyone with the link can open it, it stays online with no expiry, and it redeploys on every new approved version.`,
  confirmName: "If that name is taken, a short suffix is added.",
  confirmUndo:
    "You can unhost it at any time in Deploy, which takes the address offline, or claim it into your own Vercel account.",
  confirmHost: (number: number) => `Host version ${String(number)}`,
  intro:
    "One click puts this project online at its own permanent https://dlg-….vercel.app address. No account or sign-in is needed.",
  loading: "Loading hosting…",
  deploying: (number: number | null) =>
    number === null ? "Deploying…" : `Deploying version ${String(number)}…`,
  liveVersion: (number: number | null) =>
    number === null ? "Live." : `Live with version ${String(number)}.`,
  buildLog: "Build log",
  history: "Deploys",
  claim: "Claim on Vercel",
  claiming: "Making a claim link…",
  openClaim: "Open claim page",
  claimExpires: (at: string) => `This link works once, until ${new Date(at).toLocaleString()}.`,
  unhost: "Unhost",
  unhostNow: "Unhost now",
  unhosting: "Unhosting…",
  cancel: "Cancel",
  domains: "Custom domains",
  noHead: "Build a version first, then host it.",
} as const;

const POLL_MS = 3_000;

function useHostedState(
  tier: HostingTier,
  projectId: string,
  options: { refreshKey?: string | null; logs?: boolean } = {},
) {
  const { refreshKey, logs: withLogs = false } = options;
  const [state, setState] = useState<HostedAppState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(
    (logs = withLogs) => {
      void hostedClient.state(tier, projectId, logs).then((result) => {
        if (result.ok) {
          setState(result.data);
          setError(null);
        } else setError(result.message);
      });
    },
    [tier, projectId, withLogs],
  );
  useEffect(() => {
    load();
  }, [load, refreshKey]);
  const busy = isHostedBusy(state);
  useEffect(() => {
    if (!busy) return;
    const timer = setInterval(() => {
      load(true);
    }, POLL_MS);
    return () => {
      clearInterval(timer);
    };
  }, [busy, load]);
  return { state, setState, error, setError, load };
}

function LiveLink({ url }: { url: string }) {
  return (
    <CodeLine copy={url}>
      <a
        href={url}
        target="_blank"
        rel="noopener noreferrer"
        className="underline-offset-4 hover:underline"
      >
        {url.replace(/^https:\/\//, "")}
      </a>
    </CodeLine>
  );
}

function hostable(state: HostedAppState): boolean {
  const status = state.app?.status;
  return state.eligible && status !== "suspended" && status !== "claimed";
}

export function HostConfirm({
  open,
  version,
  address,
  busy,
  onCancel,
  onConfirm,
}: {
  open: boolean;
  version: number;
  address: string;
  busy: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const dialog = useRef<HTMLDialogElement | null>(null);
  const id = useId();
  useEffect(() => {
    const element = dialog.current;
    if (element === null) return;
    if (open && !element.open) element.showModal();
    if (!open && element.open) element.close();
  }, [open]);
  return (
    <dialog
      ref={dialog}
      aria-labelledby={`${id}-title`}
      aria-describedby={`${id}-body`}
      onClose={onCancel}
      onCancel={onCancel}
      className="dialog m-auto w-[min(32rem,calc(100vw-2rem))] p-0 text-text backdrop:bg-overlay open:animate-pop-in"
    >
      {open ? (
        <div className="flex flex-col gap-3 p-5 sm:p-6">
          <h2 id={`${id}-title`} className="title-section">
            {HOST_PANEL_COPY.confirmTitle}
          </h2>
          <p id={`${id}-body`} className="text-sm text-text-muted text-pretty">
            {HOST_PANEL_COPY.confirmBody(version)}
          </p>
          <p className="code-block text-xs break-all whitespace-normal select-all">{address}</p>
          <p className="field-hint text-pretty">{HOST_PANEL_COPY.confirmName}</p>
          <p className="text-sm text-text-muted text-pretty">{HOST_PANEL_COPY.confirmUndo}</p>
          <div className="flex flex-wrap justify-end gap-2 pt-2">
            <button type="button" className="btn btn-secondary" onClick={onCancel} autoFocus>
              {HOST_PANEL_COPY.cancel}
            </button>
            <button type="button" className="btn btn-primary" disabled={busy} onClick={onConfirm}>
              {busy ? HOST_PANEL_COPY.hosting : HOST_PANEL_COPY.confirmHost(version)}
            </button>
          </div>
        </div>
      ) : null}
    </dialog>
  );
}

export function HostButton({ tier, projectId }: { tier: HostingTier; projectId: string }) {
  const { state, setState, error, setError } = useHostedState(tier, projectId);
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState(false);
  if (state === null || !hostable(state) || !state.available) return null;
  const url = state.app?.url ?? null;
  if (url !== null && state.app?.status === "live")
    return (
      <span className="inline-flex min-w-0 max-w-full items-center gap-2">
        <StatusChip status="live" />
        <span className="min-w-0 max-w-72 flex-1">
          <LiveLink url={url} />
        </span>
      </span>
    );
  const head = state.head;
  if (head?.approved !== true) return null;
  return (
    <span className="inline-flex min-w-0 max-w-full flex-col items-start gap-1">
      <button
        type="button"
        className="btn btn-primary btn-sm"
        disabled={busy || isHostedBusy(state)}
        onClick={() => {
          setError(null);
          setAsking(true);
        }}
      >
        {busy || isHostedBusy(state) ? HOST_PANEL_COPY.hosting : HOST_PANEL_COPY.host}
      </button>
      <HostConfirm
        open={asking}
        version={head.number}
        address={state.address}
        busy={busy}
        onCancel={() => {
          setAsking(false);
        }}
        onConfirm={() => {
          setBusy(true);
          void hostedClient.host(tier, projectId).then((result) => {
            setBusy(false);
            setAsking(false);
            if (result.ok) setState(result.data);
            else setError(result.message);
          });
        }}
      />
      {error === null ? null : (
        <span role="alert" className="max-w-xs animate-fade-in text-xs break-words text-danger">
          {error}
        </span>
      )}
    </span>
  );
}

const TRIGGER_LABEL: Readonly<Record<HostedDeploy["trigger"], string>> = {
  auto: "automatic",
  host: "first host",
  manual: "manual",
  rollback: "rollback",
};

export function rollbackTargets(
  deploys: readonly HostedDeploy[],
  liveVersionId: string | null,
): Set<string> {
  const seen = new Set<string>();
  const targets = new Set<string>();
  for (const deploy of deploys) {
    if (deploy.status !== "ready" || deploy.versionId === liveVersionId) continue;
    if (seen.has(deploy.versionId)) continue;
    seen.add(deploy.versionId);
    targets.add(deploy.id);
  }
  return targets;
}

function DeployRows({
  deploys,
  liveVersionId,
  busy,
  onRollback,
}: {
  deploys: readonly HostedDeploy[];
  liveVersionId: string | null;
  busy: boolean;
  onRollback: ((versionId: string) => void) | null;
}) {
  const [asking, setAsking] = useState<string | null>(null);
  if (deploys.length === 0) return null;
  const targets = rollbackTargets(deploys, liveVersionId);
  return (
    <ul className="stagger flex min-w-0 flex-col divide-y divide-border rounded-lg border border-border">
      {deploys.slice(0, 8).map((deploy) => (
        <li key={deploy.id} className="flex min-w-0 flex-col gap-1 px-3 py-2">
          <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
            <span className="text-sm font-medium text-text tabular">
              Version {deploy.versionNumber}
            </span>
            <StatusChip status={deploy.status} />
            {deploy.versionId === liveVersionId && deploy.status === "ready" ? (
              <span className="badge badge-success">live</span>
            ) : null}
            <span className="text-xs text-text-subtle tabular @md:ml-auto">
              {TRIGGER_LABEL[deploy.trigger]}
              {" · "}
              {new Date(deploy.createdAt).toLocaleString()}
            </span>
            {onRollback !== null && targets.has(deploy.id) && asking !== deploy.id ? (
              <button
                type="button"
                className="btn btn-ghost btn-xs"
                disabled={busy}
                onClick={() => {
                  setAsking(deploy.id);
                }}
              >
                {HOST_PANEL_COPY.rollback}
              </button>
            ) : null}
          </div>
          {deploy.error === null ? null : (
            <span className="text-xs break-words text-text-muted">{deploy.error}</span>
          )}
          {onRollback !== null && asking === deploy.id ? (
            <div
              role="group"
              aria-label={HOST_PANEL_COPY.rollbackConfirm(deploy.versionNumber)}
              className="flex min-w-0 animate-fade-in flex-wrap items-center gap-x-3 gap-y-2 rounded-md border border-border bg-surface-2 px-3 py-2"
            >
              <span className="min-w-0 text-xs text-text text-pretty">
                {HOST_PANEL_COPY.rollbackConfirm(deploy.versionNumber)}
              </span>
              <span className="flex shrink-0 items-center gap-1">
                <button
                  type="button"
                  className="btn btn-secondary btn-xs"
                  disabled={busy}
                  onClick={() => {
                    setAsking(null);
                    onRollback(deploy.versionId);
                  }}
                >
                  {HOST_PANEL_COPY.rollbackNow(deploy.versionNumber)}
                </button>
                <button
                  type="button"
                  className="btn btn-ghost btn-xs"
                  autoFocus
                  onClick={() => {
                    setAsking(null);
                  }}
                >
                  {HOST_PANEL_COPY.cancel}
                </button>
              </span>
            </div>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

function ClaimSection({
  tier,
  projectId,
  onClaimed,
}: {
  tier: HostingTier;
  projectId: string;
  onClaimed: () => void;
}) {
  const [claim, setClaim] = useState<HostedClaim | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <p className="field-hint text-pretty">{HOSTED_APP_COPY.claimHelp}</p>
      {claim === null ? (
        <button
          type="button"
          className="btn btn-secondary btn-sm self-start"
          disabled={busy}
          onClick={() => {
            setBusy(true);
            setError(null);
            void hostedClient.claim(tier, projectId).then((result) => {
              setBusy(false);
              if (result.ok) setClaim(result.data);
              else setError(result.message);
            });
          }}
        >
          {busy ? HOST_PANEL_COPY.claiming : HOST_PANEL_COPY.claim}
        </button>
      ) : (
        <div className="flex min-w-0 animate-fade-in flex-col gap-1.5">
          <a
            href={claim.claimUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="btn btn-secondary btn-sm self-start"
            onClick={() => {
              setClaim(null);
              setTimeout(onClaimed, 15_000);
            }}
          >
            {HOST_PANEL_COPY.openClaim}
            <ExternalLink aria-hidden="true" />
          </a>
          <p className="field-hint">{HOST_PANEL_COPY.claimExpires(claim.expiresAt)}</p>
        </div>
      )}
      <Problem message={error} />
    </div>
  );
}

function UnhostButton({ onConfirm, busy }: { onConfirm: () => void; busy: boolean }) {
  const [asking, setAsking] = useState(false);
  if (!asking)
    return (
      <button
        type="button"
        className="btn btn-danger-ghost btn-sm self-start"
        onClick={() => {
          setAsking(true);
        }}
      >
        {HOST_PANEL_COPY.unhost}
      </button>
    );
  return (
    <div className="flex min-w-0 animate-fade-in flex-col gap-3 rounded-lg border border-danger/30 bg-danger-soft p-3">
      <p className="text-sm text-text text-pretty">{HOSTED_APP_COPY.unhostConfirm}</p>
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn btn-danger btn-sm" disabled={busy} onClick={onConfirm}>
          {busy ? HOST_PANEL_COPY.unhosting : HOST_PANEL_COPY.unhostNow}
        </button>
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          onClick={() => {
            setAsking(false);
          }}
        >
          {HOST_PANEL_COPY.cancel}
        </button>
      </div>
    </div>
  );
}

function hostedDomainOps(tier: HostingTier, projectId: string): DomainOps {
  return {
    list: () => hostedClient.domains(tier, projectId),
    add: (name) => hostedClient.addDomain(tier, projectId, name),
    verify: (name) => hostedClient.verifyDomain(tier, projectId, name),
    remove: (name) => hostedClient.removeDomain(tier, projectId, name),
  };
}

function HostCard({ status, children }: { status: string | null; children: ReactNode }) {
  const id = useId();
  return (
    <section
      aria-labelledby={id}
      className="@container card flex min-w-0 flex-col gap-4 p-4 @lg:p-5"
    >
      <div className="flex min-w-0 items-center justify-between gap-3">
        <h3 id={id} className="title-card">
          {HOST_PANEL_COPY.title}
        </h3>
        {status === null ? null : <StatusChip status={status} />}
      </div>
      {children}
    </section>
  );
}

export function HostPanel({ tier, projectId }: { tier: HostingTier; projectId: string }) {
  const { state, setState, error, setError, load } = useHostedState(tier, projectId, {
    logs: true,
  });
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState(false);
  if (state === null)
    return (
      <HostCard status={null}>
        {error === null ? (
          <div aria-busy="true" className="flex flex-col gap-3">
            <p className="sr-only">{HOST_PANEL_COPY.loading}</p>
            <div className="skeleton h-3.5 w-4/5" />
            <div className="skeleton h-3.5 w-3/5" />
            <div className="skeleton h-9 w-40 rounded-md" />
          </div>
        ) : (
          <Problem message={error} />
        )}
      </HostCard>
    );
  const app = state.app;
  const host = (versionId?: string) => {
    setBusy(true);
    setError(null);
    void hostedClient.host(tier, projectId, versionId).then((result) => {
      setBusy(false);
      setAsking(false);
      if (result.ok) setState(result.data);
      else setError(result.message);
    });
  };
  const deploying = busy || isHostedBusy(state);
  const latest = state.deploys[0] ?? null;
  const head = state.head;
  const live = app?.versionNumber ?? null;
  const manageable =
    app !== null && (app.status === "live" || app.status === "failed") && app.url !== null;
  const showLog = app !== null && (state.logs.length > 0 || app.status === "failed");
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <HostCard status={app === null ? null : app.status}>
        {!state.eligible ? (
          <p className="text-sm text-text-muted text-pretty">{state.ineligibleReason}</p>
        ) : app === null ? (
          <>
            <p className="text-sm text-text-muted text-pretty">{HOST_PANEL_COPY.intro}</p>
            {!state.available ? null : head === null ? (
              <p className="text-sm text-text-muted">{HOST_PANEL_COPY.noHead}</p>
            ) : !head.approved ? (
              <p className="text-sm text-text-muted text-pretty">
                {HOST_PANEL_COPY.headBlocked(head.number, null)}
              </p>
            ) : (
              <div className="flex min-w-0 flex-col gap-2">
                <button
                  type="button"
                  className="btn btn-primary self-start"
                  disabled={deploying}
                  onClick={() => {
                    setError(null);
                    setAsking(true);
                  }}
                >
                  {deploying ? HOST_PANEL_COPY.hosting : HOST_PANEL_COPY.host}
                </button>
                <p className="field-hint text-pretty">{HOSTED_APP_COPY.lifetime}</p>
                <HostConfirm
                  open={asking}
                  version={head.number}
                  address={state.address}
                  busy={busy}
                  onCancel={() => {
                    setAsking(false);
                  }}
                  onConfirm={() => {
                    host();
                  }}
                />
              </div>
            )}
          </>
        ) : app.status === "suspended" ? (
          <p className="text-sm text-text-muted text-pretty">{HOSTED_APP_COPY.suspended}</p>
        ) : app.status === "claimed" ? (
          <div className="flex min-w-0 flex-col gap-2">
            <p className="text-sm text-text">{HOSTED_APP_COPY.claimed}</p>
            {app.url === null ? null : <LiveLink url={app.url} />}
            <p className="field-hint text-pretty">{HOSTED_APP_COPY.claimedNext}</p>
          </div>
        ) : (
          <div className="flex min-w-0 flex-col gap-3">
            <p className="text-sm text-text-muted" aria-live="polite">
              {deploying
                ? HOST_PANEL_COPY.deploying(latest?.versionNumber ?? null)
                : app.status === "live"
                  ? HOST_PANEL_COPY.liveVersion(app.versionNumber)
                  : (app.lastError ?? "The last deploy failed.")}
            </p>
            {app.url === null ? null : <LiveLink url={app.url} />}
            {app.status === "live" ? (
              <p className="field-hint text-pretty">{HOSTED_APP_COPY.lifetime}</p>
            ) : null}
            {!state.available || head === null ? null : head.approved ? (
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  disabled={deploying}
                  onClick={() => {
                    host();
                  }}
                >
                  {deploying
                    ? HOST_PANEL_COPY.hosting
                    : head.id === app.versionId
                      ? HOST_PANEL_COPY.redeploy(head.number)
                      : HOST_PANEL_COPY.deployHead(head.number)}
                </button>
              </div>
            ) : (
              <p className="text-sm text-text-muted text-pretty">
                {HOST_PANEL_COPY.headBlocked(head.number, live)}
              </p>
            )}
          </div>
        )}
        <Problem message={error} />
        {!state.available && state.eligible ? (
          <p className="field-hint text-pretty">{HOSTED_APP_COPY.notSetUpStatus}</p>
        ) : null}
        {app !== null && app.status !== "suspended" ? (
          <div className="flex min-w-0 flex-col gap-3 border-t border-border pt-4">
            {manageable ? (
              <ClaimSection
                tier={tier}
                projectId={projectId}
                onClaimed={() => {
                  load();
                }}
              />
            ) : null}
            <UnhostButton
              busy={busy}
              onConfirm={() => {
                setBusy(true);
                setError(null);
                void hostedClient.unhost(tier, projectId).then((result) => {
                  setBusy(false);
                  if (result.ok) setState(result.data);
                  else setError(result.message);
                });
              }}
            />
          </div>
        ) : null}
      </HostCard>
      {app === null ||
      app.status === "claimed" ||
      (state.deploys.length === 0 && !showLog) ? null : (
        <Section
          title={HOST_PANEL_COPY.history}
          aside={<span className="badge tabular">{state.deploys.length}</span>}
        >
          <DeployRows
            deploys={state.deploys}
            liveVersionId={app.versionId}
            busy={deploying}
            onRollback={
              state.available && (app.status === "live" || app.status === "failed")
                ? (versionId) => {
                    host(versionId);
                  }
                : null
            }
          />
          {showLog ? (
            <details className="group min-w-0" open={app.status === "failed"}>
              <summary className="flex cursor-pointer list-none items-center gap-1.5 rounded-md text-xs font-medium text-text-muted transition-colors hover:text-text [&::-webkit-details-marker]:hidden">
                <ChevronRight
                  className="size-3.5 shrink-0 transition-transform group-open:rotate-90"
                  aria-hidden="true"
                />
                {HOST_PANEL_COPY.buildLog}
              </summary>
              <div className="mt-2 animate-fade-in">
                <LogView lines={state.logs} label={HOST_PANEL_COPY.buildLog} />
              </div>
            </details>
          ) : null}
        </Section>
      )}
      {manageable ? (
        <DomainsSection
          tier={tier}
          projectId={projectId}
          linked
          ops={hostedDomainOps(tier, projectId)}
        />
      ) : null}
    </div>
  );
}

export function hostedAppNotes(
  state: HostedAppState,
): { id: string; text: string; url: string | null }[] {
  return state.deploys
    .filter((deploy) => deploy.trigger === "auto")
    .map((deploy) => ({
      id: deploy.id,
      url: deploy.status === "ready" ? deploy.url : null,
      text:
        deploy.status === "ready"
          ? `Version ${String(deploy.versionNumber)} was redeployed to your hosted app.`
          : deploy.status === "blocked"
            ? `Version ${String(deploy.versionNumber)} was not redeployed: ${deploy.error ?? HOSTED_APP_COPY.blocked}`
            : deploy.status === "failed"
              ? `The redeploy of version ${String(deploy.versionNumber)} failed: ${deploy.error ?? "read the build log in the Deploy tab."}`
              : `Version ${String(deploy.versionNumber)} is redeploying to your hosted app.`,
    }));
}

export function HostedAppNotes({
  tier,
  projectId,
  refreshKey,
}: {
  tier: HostingTier;
  projectId: string;
  refreshKey?: string | null;
}) {
  const { state } = useHostedState(tier, projectId, { refreshKey: refreshKey ?? null });
  const notes = state === null ? [] : hostedAppNotes(state).slice(0, 5).reverse();
  if (notes.length === 0) return null;
  return (
    <ul aria-label="Hosted app redeploys" className="stagger flex min-w-0 flex-col gap-1.5">
      {notes.map((note) => (
        <li
          key={note.id}
          className="card-muted min-w-0 px-3 py-2 text-xs break-words text-text-muted"
        >
          {note.text}{" "}
          {note.url === null ? null : (
            <a
              href={note.url}
              target="_blank"
              rel="noopener noreferrer"
              className="font-mono break-all text-text underline underline-offset-4"
            >
              {note.url.replace(/^https:\/\//, "")}
            </a>
          )}
        </li>
      ))}
    </ul>
  );
}
