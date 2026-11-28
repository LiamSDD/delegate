"use client";

import { EMBED_COPY, EMBED_LIMITS, EmbedOriginSchema } from "@delegate/studio";
import { Check, Copy, RefreshCw, Trash2 } from "lucide-react";
import { useCallback, useEffect, useId, useRef, useState } from "react";

import type { EmbedActivationState, EmbedView } from "@/server/studio/embeds";

import { actionButton, Chip, primaryButton } from "../run/primitives";

export type EmbedPanelKind = "static" | "deployment";

export interface EmbedPanelProps {
  projectId: string;
  versionId: string | null;
  kind: EmbedPanelKind;
  initialDraft?: string;
  pollMs?: number;
}

export const EMBED_PANEL_COPY = {
  title: "Embed on your site",
  intro:
    "One script tag puts this version on the sites you list, inside an isolated frame. Delegate scans the exact files first, and nothing shows until you approve them.",
  deploymentIntro:
    "One script tag frames your own deployment of this server build on the sites you list. Delegate serves the loader only, never your server's pages.",
  originsLabel: "Sites that may show it, one per line",
  originsHint: `https origins such as https://www.example.com, at most ${String(EMBED_LIMITS.maxOrigins)}.`,
  deploymentLabel: "Your deployment's https address",
  deploymentConfirm:
    "This is my own deployment, and I understand Delegate does not check what it serves.",
  create: "Create embed",
  creating: "Creating…",
  copy: "Copy snippet",
  copied: "Copied",
  revoke: "Revoke",
  approve: "Approve these files",
  decline: "Decline",
  waiting: "Waiting for your approval of the scanned files",
  review: "Review the files",
  scanning: "Scanning the exact files…",
  activating: "Approved. Putting the files on the public address…",
  active: "Live on the listed sites",
  declined: "You declined these files, so nothing is shown.",
  failed: "The activation did not finish, so nothing is shown.",
  pending: "Not shown anywhere yet.",
  noVersion: "Pick a checked version (version 1 or later) to embed it.",
  update: "Update to this version",
  updatePrefix: "Update:",
  tooMany: `At most ${String(EMBED_LIMITS.maxOrigins)} sites`,
  none: "No embeds yet.",
  unavailable: "Embeds are not available here.",
} as const;

export interface OriginProblem {
  line: number;
  text: string;
  message: string;
}

export function originHint(message: string): string {
  if (message === "An origin must use https") return "Use https";
  if (message === "Wildcards are not allowed in an origin") return "No wildcards: list each site";
  if (message === "An origin has no path, query or fragment")
    return "Only the site, without a path";
  return message;
}

export function parseOriginDraft(text: string): { origins: string[]; problems: OriginProblem[] } {
  const origins: string[] = [];
  const problems: OriginProblem[] = [];
  const lines = text.split("\n").map((line) => line.trim());
  let counted = 0;
  lines.forEach((line, index) => {
    if (line === "") return;
    counted += 1;
    const number = index + 1;
    const parsed = EmbedOriginSchema.safeParse(line);
    if (!parsed.success) {
      problems.push({
        line: number,
        text: line,
        message: originHint(parsed.error.issues[0]?.message ?? "Not an origin"),
      });
      return;
    }
    if (origins.includes(parsed.data)) {
      problems.push({ line: number, text: line, message: "Listed twice" });
      return;
    }
    if (counted > EMBED_LIMITS.maxOrigins) {
      problems.push({ line: number, text: line, message: EMBED_PANEL_COPY.tooMany });
      return;
    }
    origins.push(parsed.data);
  });
  return { origins, problems };
}

const ACTIVATION_LINES: Readonly<Record<EmbedActivationState, string>> = {
  scanning: EMBED_PANEL_COPY.scanning,
  awaiting_approval: EMBED_PANEL_COPY.waiting,
  activating: EMBED_PANEL_COPY.activating,
  active: EMBED_PANEL_COPY.active,
  blocked: EMBED_COPY.scanBlocked,
  declined: EMBED_PANEL_COPY.declined,
  failed: EMBED_PANEL_COPY.failed,
};

export function embedStatusLine(view: EmbedView): string {
  if (view.embed.status === "revoked") return EMBED_COPY.revoked;
  if (view.embed.status === "active") return EMBED_PANEL_COPY.active;
  if (view.embed.status === "blocked") return EMBED_COPY.scanBlocked;
  const state = view.activation?.state;
  return state === undefined || state === "active"
    ? EMBED_PANEL_COPY.pending
    : ACTIVATION_LINES[state];
}

export function embedUpdateLine(view: EmbedView): string | null {
  const { embed, activation } = view;
  if (embed.status !== "active" || activation === null) return null;
  if (activation.versionId === embed.versionId || activation.state === "active") return null;
  return `${EMBED_PANEL_COPY.updatePrefix} ${ACTIVATION_LINES[activation.state]}`;
}

const SETTLING: ReadonlySet<EmbedActivationState> = new Set(["scanning", "activating"]);

function settling(view: EmbedView): boolean {
  return (
    view.embed.status !== "revoked" &&
    view.activation !== null &&
    SETTLING.has(view.activation.state)
  );
}

function needsPolling(views: readonly EmbedView[]): boolean {
  return views.some(settling);
}

function offersUpdate(view: EmbedView, updateTo: string | null | undefined): updateTo is string {
  const { embed, activation } = view;
  if (embed.kind !== "static" || embed.status === "revoked") return false;
  if (updateTo === null || updateTo === undefined || updateTo === embed.versionId) return false;
  if (settling(view)) return false;
  return !(activation?.versionId === updateTo && activation.state === "awaiting_approval");
}

export function SnippetBlock({ snippet }: { snippet: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex flex-col gap-2">
      <pre
        aria-label="Embed snippet"
        className="overflow-x-auto rounded-md border border-border bg-surface px-3 py-2 font-mono text-xs text-text"
      >
        <code>{snippet}</code>
      </pre>
      <button
        type="button"
        className={`${actionButton} self-start`}
        onClick={() => {
          void navigator.clipboard.writeText(snippet).then(() => {
            setCopied(true);
          });
        }}
      >
        {copied ? (
          <Check className="size-3.5" aria-hidden="true" />
        ) : (
          <Copy className="size-3.5" aria-hidden="true" />
        )}
        {copied ? EMBED_PANEL_COPY.copied : EMBED_PANEL_COPY.copy}
      </button>
    </div>
  );
}

function bytesLabel(bytes: number): string {
  return bytes < 1024 ? `${String(bytes)} bytes` : `${(bytes / 1024).toFixed(1)} KB`;
}

export interface EmbedRowProps {
  view: EmbedView;
  busy: boolean;
  updateTo?: string | null;
  onRevoke: (embedId: string) => void;
  onDecide: (embedId: string, decision: "approved" | "rejected") => void;
  onUpdate?: (embedId: string, versionId: string) => void;
}

export function EmbedRow({ view, busy, updateTo, onRevoke, onDecide, onUpdate }: EmbedRowProps) {
  const { embed, activation } = view;
  const revoked = embed.status === "revoked";
  const update = embedUpdateLine(view);
  const approval = activation?.state === "awaiting_approval" ? activation.approval : null;
  const anchor = `embed-approval-${embed.id}`;
  return (
    <li className="flex flex-col gap-3 rounded-md border border-border px-3 py-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <Chip>{embed.kind === "static" ? "static build" : "your deployment"}</Chip>
          <Chip>{embed.status}</Chip>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {onUpdate !== undefined && offersUpdate(view, updateTo) ? (
            <button
              type="button"
              className={actionButton}
              disabled={busy}
              onClick={() => {
                onUpdate(embed.id, updateTo);
              }}
            >
              <RefreshCw className="size-3.5" aria-hidden="true" />
              {EMBED_PANEL_COPY.update}
            </button>
          ) : null}
          {revoked ? null : (
            <button
              type="button"
              className={actionButton}
              disabled={busy}
              onClick={() => {
                onRevoke(embed.id);
              }}
            >
              <Trash2 className="size-3.5" aria-hidden="true" />
              {EMBED_PANEL_COPY.revoke}
            </button>
          )}
        </div>
      </div>
      <p className={revoked ? "text-sm text-text-subtle" : "text-sm text-text"} role="status">
        {embedStatusLine(view)}
        {approval === null ? null : (
          <>
            {" "}
            <a className="text-accent underline-offset-4 hover:underline" href={`#${anchor}`}>
              {EMBED_PANEL_COPY.review}
            </a>
          </>
        )}
      </p>
      {update === null ? null : <p className="text-sm text-text-muted">{update}</p>}
      <p className="text-xs text-text-muted">{embed.origins.join(", ")}</p>
      {activation?.state === "blocked" && activation.scan !== null ? (
        <ul className="space-y-1 text-xs text-danger" aria-label="Safety scan findings">
          {activation.scan.findings.map((finding, index) => (
            <li key={`${finding.rule}-${finding.path}-${String(index)}`}>
              {finding.rule} · {finding.path}
            </li>
          ))}
        </ul>
      ) : null}
      {approval === null ? null : (
        <div
          id={anchor}
          className="flex flex-col gap-2 rounded-md border border-border bg-surface px-3 py-2"
        >
          <p className="text-sm text-text">
            {String(approval.files)} files, {bytesLabel(approval.bytes)}, output{" "}
            <span className="font-mono">{approval.outputHash.slice(0, 12)}</span>
          </p>
          <ul className="max-h-32 overflow-y-auto font-mono text-xs text-text-muted">
            {approval.paths.map((path) => (
              <li key={path}>{path}</li>
            ))}
          </ul>
          <p className="text-xs text-text-muted">{approval.consent}</p>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className={primaryButton}
              disabled={busy}
              onClick={() => {
                onDecide(embed.id, "approved");
              }}
            >
              {EMBED_PANEL_COPY.approve}
            </button>
            <button
              type="button"
              className={actionButton}
              disabled={busy}
              onClick={() => {
                onDecide(embed.id, "rejected");
              }}
            >
              {EMBED_PANEL_COPY.decline}
            </button>
          </div>
        </div>
      )}
      {revoked ? null : <SnippetBlock snippet={view.snippet} />}
    </li>
  );
}

type Phase =
  | { kind: "loading" }
  | { kind: "ready" }
  | { kind: "off"; message: string }
  | { kind: "error"; message: string };

async function readError(response: Response): Promise<string> {
  try {
    const body = (await response.json()) as { error?: { message?: string } };
    return body.error?.message ?? `The request failed (HTTP ${String(response.status)}).`;
  } catch {
    return `The request failed (HTTP ${String(response.status)}).`;
  }
}

const projectEmbeds = (projectId: string) => `/api/studio/projects/${projectId}/embeds`;
const oneEmbed = (embedId: string) => `/api/studio/embeds/${embedId}`;

async function send(
  path: string,
  method: string,
  body?: unknown,
): Promise<{ ok: true; view: EmbedView } | { ok: false; message: string }> {
  try {
    const response = await fetch(path, {
      method,
      cache: "no-store",
      ...(body === undefined
        ? {}
        : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
    });
    if (!response.ok) return { ok: false, message: await readError(response) };
    return { ok: true, view: (await response.json()) as EmbedView };
  } catch {
    return { ok: false, message: "Delegate could not be reached. Check your connection." };
  }
}

type Loaded = { kind: "embeds"; embeds: EmbedView[] } | { kind: "phase"; phase: Phase };

async function fetchEmbeds(projectId: string): Promise<Loaded> {
  try {
    const response = await fetch(projectEmbeds(projectId), { cache: "no-store" });
    if (response.status === 404 || response.status === 503)
      return {
        kind: "phase",
        phase: {
          kind: "off",
          message:
            response.status === 503 ? await readError(response) : EMBED_PANEL_COPY.unavailable,
        },
      };
    if (!response.ok)
      return { kind: "phase", phase: { kind: "error", message: await readError(response) } };
    const body = (await response.json()) as { embeds: EmbedView[] };
    return { kind: "embeds", embeds: body.embeds };
  } catch {
    return {
      kind: "phase",
      phase: { kind: "error", message: "Delegate could not be reached. Check your connection." },
    };
  }
}

export function EmbedPanel({
  projectId,
  versionId,
  kind,
  initialDraft = "",
  pollMs = 1_500,
}: EmbedPanelProps) {
  const ids = useId();
  const [phase, setPhase] = useState<Phase>({ kind: "loading" });
  const [embeds, setEmbeds] = useState<EmbedView[]>([]);
  const [draft, setDraft] = useState(initialDraft);
  const [deploymentUrl, setDeploymentUrl] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const apply = useCallback((loaded: Loaded) => {
    if (loaded.kind === "embeds") {
      setEmbeds(loaded.embeds);
      setPhase({ kind: "ready" });
    } else setPhase(loaded.phase);
  }, []);

  useEffect(() => {
    let active = true;
    void fetchEmbeds(projectId).then((loaded) => {
      if (active) apply(loaded);
    });
    return () => {
      active = false;
    };
  }, [apply, projectId]);

  useEffect(() => {
    if (!needsPolling(embeds)) return;
    let active = true;
    timer.current = setTimeout(() => {
      void fetchEmbeds(projectId).then((loaded) => {
        if (active) apply(loaded);
      });
    }, pollMs);
    return () => {
      active = false;
      if (timer.current !== null) clearTimeout(timer.current);
    };
  }, [apply, embeds, pollMs, projectId]);

  const { origins, problems } = parseOriginDraft(draft);
  const deploymentReady =
    kind === "static" || (deploymentUrl.trim().startsWith("https://") && confirmed);
  const canCreate =
    !busy &&
    versionId !== null &&
    phase.kind !== "off" &&
    origins.length > 0 &&
    problems.length === 0 &&
    deploymentReady;

  const replace = (next: EmbedView) => {
    setEmbeds((current) => [next, ...current.filter((entry) => entry.embed.id !== next.embed.id)]);
  };

  const act = (work: Promise<{ ok: true; view: EmbedView } | { ok: false; message: string }>) => {
    setBusy(true);
    setMessage(null);
    void work.then((result) => {
      setBusy(false);
      if (!result.ok) setMessage(result.message);
      else replace(result.view);
    });
  };

  const create = () => {
    if (versionId === null) return;
    act(
      send(
        projectEmbeds(projectId),
        "POST",
        kind === "static"
          ? { kind, versionId, origins }
          : { kind, deploymentUrl: deploymentUrl.trim(), origins, confirm: confirmed },
      ),
    );
  };

  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm text-text-muted">
        {kind === "static" ? EMBED_PANEL_COPY.intro : EMBED_PANEL_COPY.deploymentIntro}
      </p>
      {phase.kind === "off" ? (
        <p className="text-sm text-text-muted" role="status">
          {phase.message}
        </p>
      ) : null}
      {versionId === null ? (
        <p className="text-sm text-text-muted">{EMBED_PANEL_COPY.noVersion}</p>
      ) : null}
      <form
        className="flex flex-col gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          if (canCreate) create();
        }}
      >
        {kind === "deployment" ? (
          <>
            <label className="flex flex-col gap-1 text-sm" htmlFor={`${ids}-url`}>
              {EMBED_PANEL_COPY.deploymentLabel}
            </label>
            <input
              id={`${ids}-url`}
              className="rounded-md border border-border bg-bg px-3 py-2 font-mono text-sm"
              inputMode="url"
              value={deploymentUrl}
              onChange={(event) => {
                setDeploymentUrl(event.target.value);
              }}
              placeholder="https://app.example.com"
            />
            <label className="flex items-start gap-2 text-sm text-text-muted">
              <input
                type="checkbox"
                checked={confirmed}
                onChange={(event) => {
                  setConfirmed(event.target.checked);
                }}
              />
              {EMBED_PANEL_COPY.deploymentConfirm}
            </label>
          </>
        ) : null}
        <label className="text-sm text-text" htmlFor={`${ids}-origins`}>
          {EMBED_PANEL_COPY.originsLabel}
        </label>
        <textarea
          id={`${ids}-origins`}
          className="min-h-20 rounded-md border border-border bg-bg px-3 py-2 font-mono text-sm"
          aria-describedby={`${ids}-origins-hint ${ids}-origins-problems`}
          aria-invalid={problems.length > 0}
          value={draft}
          onChange={(event) => {
            setDraft(event.target.value);
          }}
          placeholder="https://www.example.com"
          spellCheck={false}
        />
        <p id={`${ids}-origins-hint`} className="text-xs text-text-subtle">
          {EMBED_PANEL_COPY.originsHint}
        </p>
        <ul id={`${ids}-origins-problems`} className="space-y-1 text-xs text-danger">
          {problems.map((problem) => (
            <li key={`${String(problem.line)}-${problem.text}`}>
              Line {String(problem.line)}: {problem.message}
            </li>
          ))}
        </ul>
        <button type="submit" className={`${primaryButton} self-start`} disabled={!canCreate}>
          {busy ? EMBED_PANEL_COPY.creating : EMBED_PANEL_COPY.create}
        </button>
      </form>
      {message === null ? null : (
        <p role="alert" className="text-sm text-danger">
          {message}
        </p>
      )}
      {phase.kind === "error" ? (
        <p role="alert" className="text-sm text-danger">
          {phase.message}
        </p>
      ) : null}
      {phase.kind === "ready" && embeds.length === 0 ? (
        <p className="text-sm text-text-subtle">{EMBED_PANEL_COPY.none}</p>
      ) : null}
      {embeds.length === 0 ? null : (
        <ul className="flex flex-col gap-2" aria-label="Embeds of this project">
          {embeds.map((view) => (
            <EmbedRow
              key={view.embed.id}
              view={view}
              busy={busy}
              updateTo={versionId}
              onRevoke={(embedId) => {
                act(send(oneEmbed(embedId), "DELETE"));
              }}
              onDecide={(embedId, decision) => {
                act(send(`${oneEmbed(embedId)}/decision`, "POST", { decision }));
              }}
              onUpdate={(embedId, next) => {
                act(send(`${oneEmbed(embedId)}/activation`, "POST", { versionId: next }));
              }}
            />
          ))}
        </ul>
      )}
    </div>
  );
}
