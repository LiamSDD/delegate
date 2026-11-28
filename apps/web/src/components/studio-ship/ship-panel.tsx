"use client";

import {
  STUDIO_COPY,
  STUDIO_RETENTION,
  sharePath,
  type Publication,
  type ProjectView,
  type VersionView,
} from "@delegate/studio";
import {
  Code2,
  Download,
  ExternalLink,
  GitBranch,
  GitPullRequest,
  Link2,
  Trash2,
} from "lucide-react";
import Link from "next/link";
import { useId, useState } from "react";

import { shortHash } from "@/lib/studio/labels";
import { linkExpiry } from "@/lib/studio-ship/labels";
import { SETTLED_SHIP_STATES } from "@/lib/studio-ship/run-view";
import { cn } from "@/lib/utils";

import { actionButton, Chip, Eyebrow, primaryButton, useNow } from "../run/primitives";
import { EMBED_PANEL_COPY, EmbedPanel } from "../studio/embed-panel";
import { PublicLinkPanel } from "../studio-public/public-link-panel";
import {
  downloadZip,
  revokeLink,
  stackblitzFields,
  startShip,
  submitStackBlitz,
  useOrigin,
} from "./client";
import { ShipRunCard } from "./ship-run-card";
import { useShipRun } from "./use-ship-run";

export interface ShipPanelProps {
  project: ProjectView;
  version: VersionView | null;
  sharing: boolean;
  pullRequests: boolean;
  publicLinks?: boolean;
  embeds?: boolean;
}

export const SHIP_PANEL_COPY = {
  zip: "The exact files the checks ran on, plus delegate.json with their hashes and delegate-ai.json for AI features. No dependencies and no build step.",
  stackblitz:
    "Opens the files in a new StackBlitz tab, sent from your browser. Delegate's server sends nothing to StackBlitz.",
  shareIntro:
    "An unlisted link on this site, for exactly the bytes you approve. It expires, carries a bar that says a Delegate user made it, and is not indexed.",
  pullIntro:
    "Commits exactly the approved files into one directory of a repository the Delegate GitHub App covers, and opens a pull request for you to merge.",
  pullNeedsGithub:
    "Pull requests need a connected GitHub account and a repository the Delegate GitHub App covers. Download and Open in StackBlitz work for everyone.",
  scaffold: "Version 0 is the scaffold. Ship version 1 or later.",
} as const;

const EXPIRY_CHOICES = [1, 7, 14, 30] as const;

function Section({
  title,
  icon,
  children,
  id,
}: {
  title: string;
  icon: React.ReactNode;
  children: React.ReactNode;
  id: string;
}) {
  return (
    <section
      aria-labelledby={id}
      className="flex flex-col gap-3 border-t border-border pt-4 first:border-t-0 first:pt-0"
    >
      <h3 id={id} className="flex items-center gap-2 text-sm font-medium text-text">
        {icon}
        {title}
      </h3>
      {children}
    </section>
  );
}

function GuestNotice({ text }: { text: string }) {
  return (
    <div className="flex flex-col gap-2 rounded-lg border border-border bg-surface-2/60 p-3">
      <p className="text-sm text-text-muted">{text}</p>
      <Link href="/settings/connections" className={cn(actionButton, "self-start")}>
        <GitBranch className="size-3.5" aria-hidden="true" />
        Connect GitHub
      </Link>
    </div>
  );
}

function LiveLinks({
  projectId,
  publications,
  origin,
}: {
  projectId: string;
  publications: readonly Publication[];
  origin: string;
}) {
  const now = useNow(true, 60_000);
  const [revoked, setRevoked] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const shown = publications.filter(
    (publication) => publication.status !== "revoked" && !revoked.has(publication.slug),
  );
  if (shown.length === 0) return null;
  return (
    <div className="flex flex-col gap-2">
      <Eyebrow>Links of this project</Eyebrow>
      <ul className="flex flex-col gap-2">
        {shown.map((publication) => {
          const live = publication.status === "live" && Date.parse(publication.expiresAt) > now;
          return (
            <li
              key={publication.id}
              className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border px-3 py-2"
            >
              <div className="min-w-0">
                {live ? (
                  <a
                    href={sharePath(publication.slug)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="block truncate font-mono text-sm text-accent underline-offset-4 hover:underline"
                  >
                    {`${origin}${sharePath(publication.slug)}`}
                  </a>
                ) : (
                  <span className="block truncate font-mono text-sm text-text-subtle">
                    {sharePath(publication.slug)}
                  </span>
                )}
                <p className="text-xs text-text-muted">
                  {publication.status === "suspended"
                    ? `Taken down${publication.suspendedReason === null ? "" : `: ${publication.suspendedReason}`}. Only Delegate's operator can restore it.`
                    : live
                      ? linkExpiry(publication.expiresAt, now)
                      : "Expired"}
                  {publication.reports > 0
                    ? ` · ${String(publication.reports)} report${publication.reports === 1 ? "" : "s"}`
                    : ""}
                  {` · output ${shortHash(publication.outputHash)}`}
                </p>
              </div>
              {live ? (
                <button
                  type="button"
                  className={actionButton}
                  disabled={busy === publication.slug}
                  onClick={() => {
                    setBusy(publication.slug);
                    setError(null);
                    void revokeLink(projectId, publication.slug).then((result) => {
                      setBusy(null);
                      if (result.ok) setRevoked(new Set([...revoked, publication.slug]));
                      else setError(result.message);
                    });
                  }}
                >
                  <Trash2 className="size-3.5" aria-hidden="true" />
                  Revoke
                </button>
              ) : null}
            </li>
          );
        })}
      </ul>
      {error === null ? null : (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
    </div>
  );
}

export function ShipPanel({
  project,
  version,
  sharing,
  pullRequests,
  publicLinks = false,
  embeds = false,
}: ShipPanelProps) {
  const ids = useId();
  const origin = useOrigin();
  const projectId = project.project.id;
  const connected = project.allowance.githubLogin !== null && project.allowance.canPublish;
  const [exportState, setExportState] = useState<{
    busy: "zip" | "stackblitz" | null;
    message: string | null;
  }>({
    busy: null,
    message: null,
  });
  const [days, setDays] = useState<number>(STUDIO_RETENTION.publication.defaultDays);
  const [repo, setRepo] = useState("");
  const [base, setBase] = useState("");
  const [directory, setDirectory] = useState("site");
  const [starting, setStarting] = useState<"share" | "pull_request" | null>(null);
  const [startError, setStartError] = useState<string | null>(null);
  const share = useShipRun();
  const pull = useShipRun();

  if (version === null)
    return <p className="text-sm text-text-muted">Pick a version to download or ship it.</p>;
  const versionId = version.version.id;
  const scaffold = version.version.status === "scaffold";

  const begin = (target: "share" | "pull_request") => {
    setStarting(target);
    setStartError(null);
    void startShip(
      projectId,
      target === "share"
        ? { target, versionId, expiresInDays: days }
        : {
            target,
            versionId,
            repo: repo.trim(),
            ...(base.trim() === "" ? {} : { base: base.trim() }),
            ...(directory.trim() === "" ? {} : { directory: directory.trim() }),
          },
    ).then((result) => {
      setStarting(null);
      if (!result.ok) {
        setStartError(result.message);
        return;
      }
      (target === "share" ? share : pull).follow(result.data.runId);
    });
  };

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center gap-2">
        <Eyebrow>Ship version {String(version.version.number)}</Eyebrow>
        <Chip>output {shortHash(version.version.outputHash)}</Chip>
      </div>

      <Section
        id={`${ids}-download`}
        title="Download or open elsewhere"
        icon={<Download className="size-4 text-text-subtle" aria-hidden="true" />}
      >
        <p className="text-sm text-text-muted">{SHIP_PANEL_COPY.zip}</p>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className={primaryButton}
            disabled={exportState.busy !== null}
            onClick={() => {
              setExportState({ busy: "zip", message: null });
              void downloadZip(projectId, versionId).then((result) => {
                setExportState({ busy: null, message: result.ok ? null : result.message });
              });
            }}
          >
            <Download className="size-3.5" aria-hidden="true" />
            {exportState.busy === "zip" ? "Preparing…" : "Download zip"}
          </button>
          <button
            type="button"
            className={actionButton}
            disabled={exportState.busy !== null}
            onClick={() => {
              setExportState({ busy: "stackblitz", message: null });
              void stackblitzFields(projectId, versionId).then((result) => {
                setExportState({ busy: null, message: result.ok ? null : result.message });
                if (result.ok) submitStackBlitz(result.data);
              });
            }}
          >
            <ExternalLink className="size-3.5" aria-hidden="true" />
            {exportState.busy === "stackblitz" ? "Opening…" : "Open in StackBlitz"}
          </button>
        </div>
        <p className="text-xs text-text-subtle">{SHIP_PANEL_COPY.stackblitz}</p>
        {exportState.message === null ? null : (
          <p role="alert" className="text-sm text-danger">
            {exportState.message}
          </p>
        )}
      </Section>

      {sharing ? (
        <Section
          id={`${ids}-share`}
          title="Share link"
          icon={<Link2 className="size-4 text-text-subtle" aria-hidden="true" />}
        >
          <p className="text-sm text-text-muted">{SHIP_PANEL_COPY.shareIntro}</p>
          {!connected ? (
            <GuestNotice text={STUDIO_COPY.shareNeedsGithub} />
          ) : (
            <>
              <div className="flex flex-wrap items-end gap-2">
                <label className="flex flex-col gap-1 text-sm">
                  <span className="text-xs text-text-muted">Expires after</span>
                  <select
                    value={days}
                    onChange={(event) => {
                      setDays(Number(event.target.value));
                    }}
                    className="h-8 rounded-md border border-border bg-surface px-2 text-sm"
                  >
                    {EXPIRY_CHOICES.map((choice) => (
                      <option key={choice} value={choice}>
                        {choice === 1 ? "1 day" : `${String(choice)} days`}
                      </option>
                    ))}
                  </select>
                </label>
                <button
                  type="button"
                  className={primaryButton}
                  disabled={
                    scaffold ||
                    starting !== null ||
                    (share.view !== null && !SETTLED_SHIP_STATES.has(share.view.state))
                  }
                  onClick={() => {
                    begin("share");
                  }}
                >
                  {starting === "share" ? "Starting…" : "Review and share"}
                </button>
              </div>
              <p className="text-xs text-text-subtle">
                Never past the project's own expiry. {STUDIO_COPY.shareReports} At most{" "}
                {String(STUDIO_RETENTION.publication.livePerWorkspace)} live links, and{" "}
                {String(STUDIO_RETENTION.publication.perDay)} new links a day.
              </p>
            </>
          )}
          {scaffold ? <p className="text-sm text-text-muted">{SHIP_PANEL_COPY.scaffold}</p> : null}
          {share.view === null ? null : (
            <ShipRunCard
              view={share.view}
              busy={share.busy}
              onDecide={share.decide}
              origin={origin}
            />
          )}
          {share.error === null ? null : (
            <p role="alert" className="text-sm text-danger">
              {share.error}
            </p>
          )}
          <LiveLinks projectId={projectId} publications={project.publications} origin={origin} />
        </Section>
      ) : null}

      {publicLinks && !connected ? (
        <Section
          id={`${ids}-public`}
          title="Public link for guests"
          icon={<Link2 className="size-4 text-text-subtle" aria-hidden="true" />}
        >
          <PublicLinkPanel projectId={projectId} versionId={versionId} />
        </Section>
      ) : null}

      {embeds ? (
        <Section
          id={`${ids}-embed`}
          title={EMBED_PANEL_COPY.title}
          icon={<Code2 className="size-4 text-text-subtle" aria-hidden="true" />}
        >
          <EmbedPanel projectId={projectId} versionId={scaffold ? null : versionId} kind="static" />
        </Section>
      ) : null}

      {pullRequests ? (
        <Section
          id={`${ids}-pull`}
          title="Pull request"
          icon={<GitPullRequest className="size-4 text-text-subtle" aria-hidden="true" />}
        >
          <p className="text-sm text-text-muted">{SHIP_PANEL_COPY.pullIntro}</p>
          {!connected ? (
            <GuestNotice text={SHIP_PANEL_COPY.pullNeedsGithub} />
          ) : (
            <form
              className="flex flex-col gap-2"
              onSubmit={(event) => {
                event.preventDefault();
                begin("pull_request");
              }}
            >
              <label className="flex flex-col gap-1 text-sm">
                <span className="text-xs text-text-muted">Repository (owner/name)</span>
                <input
                  value={repo}
                  required
                  pattern="[A-Za-z0-9][A-Za-z0-9-]{0,38}/[\w.\-]{1,100}"
                  placeholder="octocat/my-site"
                  autoComplete="off"
                  onChange={(event) => {
                    setRepo(event.target.value);
                  }}
                  className="h-8 rounded-md border border-border bg-surface px-2 font-mono text-sm"
                />
              </label>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <label className="flex flex-col gap-1 text-sm">
                  <span className="text-xs text-text-muted">
                    Base branch (default branch if empty)
                  </span>
                  <input
                    value={base}
                    placeholder="main"
                    autoComplete="off"
                    onChange={(event) => {
                      setBase(event.target.value);
                    }}
                    className="h-8 rounded-md border border-border bg-surface px-2 font-mono text-sm"
                  />
                </label>
                <label className="flex flex-col gap-1 text-sm">
                  <span className="text-xs text-text-muted">Directory (never .github)</span>
                  <input
                    value={directory}
                    autoComplete="off"
                    onChange={(event) => {
                      setDirectory(event.target.value);
                    }}
                    className="h-8 rounded-md border border-border bg-surface px-2 font-mono text-sm"
                  />
                </label>
              </div>
              <button
                type="submit"
                className={cn(primaryButton, "self-start")}
                disabled={scaffold || starting !== null}
              >
                {starting === "pull_request" ? "Starting…" : "Review and open a pull request"}
              </button>
            </form>
          )}
          {pull.view === null ? null : (
            <ShipRunCard view={pull.view} busy={pull.busy} onDecide={pull.decide} origin={origin} />
          )}
          {pull.error === null ? null : (
            <p role="alert" className="text-sm text-danger">
              {pull.error}
            </p>
          )}
        </Section>
      ) : null}

      {startError === null ? null : (
        <p role="alert" className="text-sm text-danger">
          {startError}
        </p>
      )}
    </div>
  );
}
