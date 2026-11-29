"use client";

import {
  HOSTED_APP_COPY,
  type HostedAppState,
  type HostedClaim,
  type HostedDeploy,
  type HostingTier,
} from "@delegate/studio";
import { useCallback, useEffect, useState } from "react";

import { hostedClient, isHostedBusy } from "@/lib/studio/hosted-client";

import {
  CodeLine,
  DomainsSection,
  LogView,
  PanelSkeleton,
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

export function HostButton({ tier, projectId }: { tier: HostingTier; projectId: string }) {
  const { state, setState, error, setError } = useHostedState(tier, projectId);
  const [busy, setBusy] = useState(false);
  if (state === null || !hostable(state)) return null;
  const url = state.app?.url ?? null;
  if (url !== null && state.app?.status === "live")
    return (
      <span className="inline-flex min-w-0 max-w-full items-center gap-2">
        <StatusChip status="live" />
        <span className="min-w-0 max-w-72">
          <LiveLink url={url} />
        </span>
      </span>
    );
  return (
    <span className="inline-flex flex-col items-start gap-1">
      <button
        type="button"
        className="btn btn-primary btn-sm"
        disabled={busy || isHostedBusy(state)}
        onClick={() => {
          setBusy(true);
          setError(null);
          void hostedClient.host(tier, projectId).then((result) => {
            setBusy(false);
            if (result.ok) setState(result.data);
            else setError(result.message);
          });
        }}
      >
        {busy || isHostedBusy(state) ? HOST_PANEL_COPY.hosting : HOST_PANEL_COPY.host}
      </button>
      {error === null ? null : (
        <span role="alert" className="max-w-xs text-xs text-danger">
          {error}
        </span>
      )}
    </span>
  );
}

function DeployRows({ deploys }: { deploys: readonly HostedDeploy[] }) {
  if (deploys.length === 0) return null;
  return (
    <ul className="flex flex-col divide-y divide-border rounded-md border border-border">
      {deploys.slice(0, 8).map((deploy) => (
        <li key={deploy.id} className="flex min-w-0 flex-col gap-0.5 px-3 py-2 text-sm">
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <StatusChip status={deploy.status} />
            <span className="text-text tabular">Version {deploy.versionNumber}</span>
            <span className="text-2xs text-text-subtle tabular">
              {deploy.trigger === "auto"
                ? "automatic"
                : deploy.trigger === "host"
                  ? "first host"
                  : "manual"}
              {" · "}
              {new Date(deploy.createdAt).toLocaleString()}
            </span>
          </span>
          {deploy.error === null ? null : (
            <span className="text-xs break-words text-text-muted">{deploy.error}</span>
          )}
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
    <div className="flex flex-col gap-2">
      <p className="field-hint max-w-prose">{HOSTED_APP_COPY.claimHelp}</p>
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
        <div className="flex flex-col gap-1.5">
          <a
            href={claim.claimUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="btn btn-primary btn-sm self-start"
            onClick={() => {
              setClaim(null);
              setTimeout(onClaimed, 15_000);
            }}
          >
            {HOST_PANEL_COPY.openClaim}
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
        className="btn btn-secondary btn-sm self-start"
        onClick={() => {
          setAsking(true);
        }}
      >
        {HOST_PANEL_COPY.unhost}
      </button>
    );
  return (
    <div className="flex flex-col gap-3 rounded-lg border border-danger/30 bg-danger-soft p-3">
      <p className="max-w-prose text-sm text-text">{HOSTED_APP_COPY.unhostConfirm}</p>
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

export function HostPanel({ tier, projectId }: { tier: HostingTier; projectId: string }) {
  const { state, setState, error, setError, load } = useHostedState(tier, projectId, {
    logs: true,
  });
  const [busy, setBusy] = useState(false);
  if (state === null)
    return (
      <Section title={HOST_PANEL_COPY.title}>
        {error === null ? (
          <PanelSkeleton label={HOST_PANEL_COPY.loading} />
        ) : (
          <Problem message={error} />
        )}
      </Section>
    );
  const app = state.app;
  const host = () => {
    setBusy(true);
    setError(null);
    void hostedClient.host(tier, projectId).then((result) => {
      setBusy(false);
      if (result.ok) setState(result.data);
      else setError(result.message);
    });
  };
  const deploying = busy || isHostedBusy(state);
  const latest = state.deploys[0] ?? null;
  return (
    <Section
      title={HOST_PANEL_COPY.title}
      aside={app === null ? null : <StatusChip status={app.status} />}
    >
      {!state.eligible ? (
        <p className="max-w-prose text-sm text-text-muted">{state.ineligibleReason}</p>
      ) : app === null ? (
        <>
          <p className="max-w-prose text-sm text-text-muted">{HOST_PANEL_COPY.intro}</p>
          <button
            type="button"
            className="btn btn-primary self-start"
            disabled={deploying}
            onClick={host}
          >
            {deploying ? HOST_PANEL_COPY.hosting : HOST_PANEL_COPY.host}
          </button>
          <p className="field-hint max-w-prose">{HOSTED_APP_COPY.lifetime}</p>
        </>
      ) : app.status === "suspended" ? (
        <p className="max-w-prose text-sm text-text-muted">{HOSTED_APP_COPY.suspended}</p>
      ) : app.status === "claimed" ? (
        <div className="flex min-w-0 flex-col gap-2">
          <p className="text-sm text-text">{HOSTED_APP_COPY.claimed}</p>
          {app.url === null ? null : <LiveLink url={app.url} />}
          <p className="field-hint max-w-prose">{HOSTED_APP_COPY.claimedNext}</p>
        </div>
      ) : (
        <>
          {app.url === null ? null : <LiveLink url={app.url} />}
          <p className="text-sm text-text-muted">
            {deploying
              ? HOST_PANEL_COPY.deploying(latest?.versionNumber ?? null)
              : app.status === "live"
                ? HOST_PANEL_COPY.liveVersion(app.versionNumber)
                : (app.lastError ?? "The last deploy failed.")}
          </p>
          {app.status === "live" ? (
            <p className="field-hint max-w-prose">{HOSTED_APP_COPY.lifetime}</p>
          ) : null}
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={deploying}
              onClick={host}
            >
              {deploying
                ? HOST_PANEL_COPY.hosting
                : HOST_PANEL_COPY.redeploy(latest?.versionNumber ?? app.versionNumber ?? 0)}
            </button>
          </div>
        </>
      )}
      <Problem message={error} />
      {!state.available && state.eligible ? (
        <p className="field-hint max-w-prose">{HOSTED_APP_COPY.notSetUpStatus}</p>
      ) : null}
      {app === null || app.status === "claimed" ? null : (
        <>
          <DeployRows deploys={state.deploys} />
          {state.logs.length > 0 || app.status === "failed" ? (
            <details className="min-w-0" open={app.status === "failed"}>
              <summary className="cursor-pointer rounded-md text-xs font-medium text-text-muted transition-colors hover:text-text">
                {HOST_PANEL_COPY.buildLog}
              </summary>
              <div className="mt-2">
                <LogView lines={state.logs} label={HOST_PANEL_COPY.buildLog} />
              </div>
            </details>
          ) : null}
        </>
      )}
      {app !== null && (app.status === "live" || app.status === "failed") && app.url !== null ? (
        <>
          <ClaimSection
            tier={tier}
            projectId={projectId}
            onClaimed={() => {
              load();
            }}
          />
          <DomainsSection
            tier={tier}
            projectId={projectId}
            linked
            ops={hostedDomainOps(tier, projectId)}
          />
        </>
      ) : null}
      {app !== null && app.status !== "suspended" ? (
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
      ) : null}
    </Section>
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
    <ul aria-label="Hosted app redeploys" className="flex flex-col gap-1">
      {notes.map((note) => (
        <li
          key={note.id}
          className="min-w-0 rounded-lg border border-border bg-surface-2 px-3 py-2 text-xs text-text-muted"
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
