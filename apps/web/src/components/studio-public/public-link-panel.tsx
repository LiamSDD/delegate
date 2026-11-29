"use client";

import { PUBLIC_SCAN_BLOCKING, STUDIO_PUBLIC_COPY, type PublicScanFinding } from "@delegate/studio";
import { Copy } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import type { PublicLinksView, PublicLinkView, PublicRunView } from "@/server/studio/public-api";

import { expiryLabel, RULE_LABELS } from "./labels";

export interface PublicLinkPanelProps {
  projectId: string;
  versionId: string | null;
  pollMs?: number;
}

type Phase =
  | { kind: "loading" }
  | { kind: "off"; message: string }
  | { kind: "ready" }
  | { kind: "run"; run: PublicRunView }
  | { kind: "error"; message: string };

const SETTLED = new Set(["published", "blocked", "private", "declined", "failed"]);

async function readError(response: Response): Promise<string> {
  try {
    const body = (await response.json()) as { error?: { message?: string } };
    return body.error?.message ?? `The request failed (HTTP ${String(response.status)}).`;
  } catch {
    return `The request failed (HTTP ${String(response.status)}).`;
  }
}

function useNow(intervalMs = 30_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => {
      setNow(Date.now());
    }, intervalMs);
    return () => {
      clearInterval(timer);
    };
  }, [intervalMs]);
  return now;
}

function Findings({ findings }: { findings: readonly PublicScanFinding[] }) {
  if (findings.length === 0) return null;
  return (
    <ul className="flex flex-col gap-2" aria-label="Safety scan findings">
      {findings.map((finding, index) => (
        <li
          key={`${finding.rule}-${finding.path}-${String(index)}`}
          className="min-w-0 rounded-md border border-border bg-surface px-3 py-2 text-sm"
        >
          <span
            className={
              PUBLIC_SCAN_BLOCKING[finding.rule] === "block"
                ? "font-medium text-danger"
                : "font-medium text-warning"
            }
          >
            {RULE_LABELS[finding.rule]}
          </span>
          <span className="break-all text-text-muted">
            {" "}
            · {finding.path}
            {finding.blockId === null ? "" : ` · block ${finding.blockId}`}
          </span>
          <p className="mt-0.5 text-xs break-words text-text-muted">{finding.evidence}</p>
        </li>
      ))}
    </ul>
  );
}

function LinkRow({
  link,
  now,
  onRemove,
  busy,
  suspendedCopy,
}: {
  link: PublicLinkView;
  now: number;
  onRemove: (id: string) => void;
  busy: boolean;
  suspendedCopy: string;
}) {
  const live = link.status === "live" && Date.parse(link.expiresAt) > now;
  return (
    <li className="card flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-2 px-3 py-2">
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        {live ? (
          <a
            className="link block truncate font-mono text-xs"
            href={link.url}
            target="_blank"
            rel="noopener noreferrer"
          >
            {link.url}
          </a>
        ) : (
          <span className="block truncate font-mono text-xs text-text-subtle">{link.url}</span>
        )}
        <p className="text-xs text-text-muted">
          {live
            ? expiryLabel(link.expiresAt, now)
            : link.status === "suspended"
              ? suspendedCopy
              : link.status === "removed"
                ? "Removed"
                : "Expired"}
          {link.reports > 0
            ? ` · ${String(link.reports)} report${link.reports === 1 ? "" : "s"}`
            : ""}
        </p>
      </div>
      {live ? (
        <Button
          size="sm"
          variant="secondary"
          disabled={busy}
          onClick={() => {
            onRemove(link.id);
          }}
        >
          Remove
        </Button>
      ) : null}
    </li>
  );
}

type LoadedLinks = { kind: "links"; view: PublicLinksView } | { kind: "phase"; phase: Phase };

async function fetchLinks(projectId: string): Promise<LoadedLinks> {
  const response = await fetch(`/api/studio/projects/${projectId}/public`, { cache: "no-store" });
  if (response.status === 503) {
    const view = (await response.json()) as PublicLinksView;
    return {
      kind: "phase",
      phase: {
        kind: "off",
        message: view.origin.enabled ? "Public links are switched off." : view.origin.message,
      },
    };
  }
  if (!response.ok)
    return { kind: "phase", phase: { kind: "error", message: await readError(response) } };
  return { kind: "links", view: (await response.json()) as PublicLinksView };
}

export function PublicLinkPanel({ projectId, versionId, pollMs = 1_500 }: PublicLinkPanelProps) {
  const [phase, setPhase] = useState<Phase>({ kind: "loading" });
  const [links, setLinks] = useState<PublicLinksView | null>(null);
  const [busy, setBusy] = useState(false);
  const now = useNow();
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const applyLinks = useCallback((loaded: LoadedLinks) => {
    if (loaded.kind === "links") {
      setLinks(loaded.view);
      setPhase((current) => (current.kind === "loading" ? { kind: "ready" } : current));
    } else setPhase(loaded.phase);
  }, []);

  const loadLinks = useCallback(async () => {
    applyLinks(await fetchLinks(projectId));
  }, [applyLinks, projectId]);

  useEffect(() => {
    let active = true;
    void fetchLinks(projectId).then((loaded) => {
      if (active) applyLinks(loaded);
    });
    return () => {
      active = false;
      if (timer.current !== null) clearTimeout(timer.current);
    };
  }, [applyLinks, projectId]);

  const follow = useCallback(
    (runId: string) => {
      const tick = async () => {
        const response = await fetch(`/api/studio/public/${runId}`, { cache: "no-store" });
        if (!response.ok) {
          setPhase({ kind: "error", message: await readError(response) });
          return;
        }
        const run = (await response.json()) as PublicRunView;
        setPhase({ kind: "run", run });
        if (run.state === "published") void loadLinks();
        if (!SETTLED.has(run.state) && run.state !== "awaiting_approval")
          timer.current = setTimeout(() => void tick(), pollMs);
      };
      void tick();
    },
    [loadLinks, pollMs],
  );

  const start = async () => {
    if (versionId === null) return;
    setBusy(true);
    try {
      const response = await fetch(`/api/studio/projects/${projectId}/public`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ versionId }),
      });
      if (!response.ok) {
        setPhase({ kind: "error", message: await readError(response) });
        return;
      }
      const { runId } = (await response.json()) as { runId: string };
      follow(runId);
    } finally {
      setBusy(false);
    }
  };

  const decide = async (runId: string, decision: "approved" | "rejected") => {
    setBusy(true);
    try {
      const response = await fetch(`/api/studio/public/${runId}/decision`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ decision }),
      });
      if (!response.ok) {
        setPhase({ kind: "error", message: await readError(response) });
        return;
      }
      follow(runId);
    } finally {
      setBusy(false);
    }
  };

  const remove = async (linkId: string) => {
    setBusy(true);
    try {
      const response = await fetch(`/api/studio/public/links/${linkId}`, { method: "DELETE" });
      if (!response.ok) setPhase({ kind: "error", message: await readError(response) });
      await loadLinks();
    } finally {
      setBusy(false);
    }
  };

  if (phase.kind === "loading")
    return (
      <section aria-busy="true" className="flex flex-col gap-2">
        <p className="sr-only">Checking whether public links are available…</p>
        <div className="skeleton h-5 w-48" />
        <div className="skeleton h-4 w-full" />
        <div className="skeleton h-4 w-2/3" />
        <div className="skeleton mt-1 h-8 w-36" />
      </section>
    );
  if (phase.kind === "off")
    return (
      <section className="flex flex-col gap-1">
        <h3 className="text-sm font-medium text-text">Public link</h3>
        <p className="text-sm text-text-muted">{phase.message}</p>
      </section>
    );

  const run = phase.kind === "run" ? phase.run : null;
  return (
    <section className="flex min-w-0 flex-col gap-3" aria-labelledby="public-link-title">
      <div className="flex flex-col gap-1">
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
          <h3 id="public-link-title" className="text-sm text-text">
            Public link for {String(links?.limits.hours ?? 72)} hours
          </h3>
          {links?.origin.enabled === true ? (
            <span className="min-w-0 font-mono text-2xs break-all text-text-subtle">
              {links.origin.origin}
            </span>
          ) : null}
        </div>
        <p className="field-hint text-pretty">
          Hosted on a separate address with a banner every visitor sees, hidden from search engines,
          and deleted after {String(links?.limits.hours ?? 72)} hours. An automatic safety scan runs
          first; then you approve the exact pages. {links?.copy.reports}
        </p>
      </div>
      <figure className="rounded-lg border border-warning/30 bg-warning-soft px-3 py-2 text-xs text-warning">
        <figcaption className="sr-only">The banner shown above your page</figcaption>
        {links?.copy.banner}
      </figure>

      {phase.kind === "error" ? (
        <p
          role="alert"
          className="rounded-lg border border-danger/30 bg-danger-soft px-3 py-2 text-sm text-danger"
        >
          {phase.message}
        </p>
      ) : null}

      {run === null || run.state === "declined" ? (
        <div className="flex flex-wrap items-center gap-3">
          <Button size="sm" disabled={busy || versionId === null} onClick={() => void start()}>
            Check and publish
          </Button>
          {run?.state === "declined" ? (
            <span className="text-sm text-text-muted">
              Not published. Nothing left your project.
            </span>
          ) : null}
          {versionId === null ? (
            <span className="text-sm text-text-muted">Build a version first.</span>
          ) : null}
        </div>
      ) : null}

      {run?.state === "scanning" || run?.state === "publishing" ? (
        <p aria-live="polite" className="flex items-start gap-2 text-sm text-text-muted">
          <span
            aria-hidden="true"
            className="mt-2 size-1.5 shrink-0 rounded-full bg-accent motion-safe:animate-pulse"
          />
          {run.state === "scanning"
            ? "Rebuilding the page and running the safety scan…"
            : "Publishing through the database, which checks every limit again…"}
        </p>
      ) : null}

      {run?.state === "awaiting_approval" && run.approval !== null ? (
        <div className="flex min-w-0 flex-col gap-3 rounded-lg border border-border bg-surface-2 p-3">
          <p className="text-sm font-medium text-text">
            The safety scan found nothing. Approve these exact pages?
          </p>
          <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 text-sm">
            <dt className="text-text-muted">Pages</dt>
            <dd className="tabular">
              {String(run.approval.pages)} page{run.approval.pages === 1 ? "" : "s"},{" "}
              {String(run.approval.files)} files,{" "}
              {String(Math.max(1, Math.round(run.approval.bytes / 1024)))} KB
            </dd>
            <dt className="text-text-muted">Address</dt>
            <dd className="font-mono text-xs leading-5 break-all">{run.approval.origin}/p/…</dd>
            <dt className="text-text-muted">For</dt>
            <dd>{String(run.approval.hours)} hours, then deleted</dd>
            <dt className="text-text-muted">Bytes</dt>
            <dd className="font-mono text-xs leading-5">{run.approval.outputHash.slice(0, 16)}</dd>
          </dl>
          <p className="field-hint">{run.approval.consent}</p>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" disabled={busy} onClick={() => void decide(run.runId, "approved")}>
              Approve and publish
            </Button>
            <Button
              size="sm"
              variant="secondary"
              disabled={busy}
              onClick={() => void decide(run.runId, "rejected")}
            >
              Keep private
            </Button>
          </div>
        </div>
      ) : null}

      {run?.state === "blocked" || run?.state === "private" || run?.state === "failed" ? (
        <div className="flex min-w-0 flex-col gap-3">
          <p role="status" className="text-sm text-text">
            {run.error?.message}
          </p>
          <Findings findings={run.scan?.findings ?? []} />
          {run.state === "failed" ? (
            <Button
              className="self-start"
              size="sm"
              variant="secondary"
              disabled={busy}
              onClick={() => void start()}
            >
              Try again
            </Button>
          ) : null}
        </div>
      ) : null}

      {run?.state === "published" && run.link !== null ? (
        <div className="flex min-w-0 flex-col gap-3 rounded-lg border border-success/30 bg-success-soft p-3">
          <p className="text-sm font-medium text-success">
            Live. {expiryLabel(run.link.expiresAt, now)}.
          </p>
          <div className="flex min-w-0 items-center gap-2 rounded-md border border-border bg-surface-2 py-1 pr-1 pl-3">
            <code className="min-w-0 flex-1 truncate py-0.5 font-mono text-xs text-text">
              {run.link.url}
            </code>
            <Button
              size="xs"
              variant="ghost"
              onClick={() => void navigator.clipboard.writeText(run.link?.url ?? "")}
            >
              <Copy aria-hidden="true" />
              Copy
            </Button>
          </div>
        </div>
      ) : null}

      {links !== null && links.links.length > 0 ? (
        <div className="flex min-w-0 flex-col gap-2">
          <h4 className="eyebrow">Public links of this project</h4>
          <ul className="flex flex-col gap-2">
            {links.links.map((link) => (
              <LinkRow
                key={link.id}
                link={link}
                now={now}
                busy={busy}
                onRemove={(id) => void remove(id)}
                suspendedCopy={STUDIO_PUBLIC_COPY.suspended}
              />
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  );
}
