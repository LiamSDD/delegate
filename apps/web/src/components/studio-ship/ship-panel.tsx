"use client";

import {
  STUDIO_COPY,
  STUDIO_RETENTION,
  sharePath,
  type Publication,
  type ProjectView,
  type VersionView,
} from "@delegate/studio";
import Link from "next/link";
import { useId, useState } from "react";

import { EmptyState } from "@/components/ui/page";
import { shortHash } from "@/lib/studio/labels";
import { linkExpiry } from "@/lib/studio-ship/labels";
import { SETTLED_SHIP_STATES } from "@/lib/studio-ship/run-view";

import { useNow } from "../run/primitives";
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
  description,
  children,
  id,
}: {
  title: string;
  description?: string;
  children: React.ReactNode;
  id: string;
}) {
  return (
    <section
      aria-labelledby={id}
      className="@container card flex min-w-0 flex-col gap-3 p-4 @lg:gap-4 @lg:p-5"
    >
      <div className="flex min-w-0 flex-col gap-1">
        <h3 id={id} className="title-card">
          {title}
        </h3>
        {description === undefined ? null : <p className="field-hint text-pretty">{description}</p>}
      </div>
      {children}
    </section>
  );
}

function Alert({ message }: { message: string | null }) {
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

function GithubNotice({ text }: { text: string }) {
  return (
    <div className="card-muted flex min-w-0 flex-col gap-3 p-3 @lg:flex-row @lg:items-center @lg:justify-between">
      <p className="min-w-0 text-sm text-text-muted text-pretty">{text}</p>
      <Link
        href="/settings/connections"
        className="btn btn-secondary btn-sm self-start @lg:self-auto"
      >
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
    <div className="flex min-w-0 flex-col gap-2">
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs font-medium text-text-muted">Links of this project</p>
        <span className="badge tabular">{shown.length}</span>
      </div>
      <ul className="flex min-w-0 flex-col divide-y divide-border rounded-lg border border-border">
        {shown.map((publication) => {
          const live = publication.status === "live" && Date.parse(publication.expiresAt) > now;
          return (
            <li
              key={publication.id}
              className="flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-2 px-3 py-2.5"
            >
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <div className="flex min-w-0 items-center gap-2">
                  {live ? (
                    <span className="badge badge-success shrink-0">live</span>
                  ) : publication.status === "suspended" ? (
                    <span className="badge badge-danger shrink-0">suspended</span>
                  ) : null}
                  {live ? (
                    <a
                      href={sharePath(publication.slug)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="link block min-w-0 truncate font-mono text-xs"
                    >
                      {`${origin}${sharePath(publication.slug)}`}
                    </a>
                  ) : (
                    <span className="block min-w-0 truncate font-mono text-xs text-text-subtle">
                      {sharePath(publication.slug)}
                    </span>
                  )}
                </div>
                <p className="text-xs break-words text-text-muted">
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
                  className="btn btn-danger-ghost btn-xs"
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
                  Revoke
                </button>
              ) : null}
            </li>
          );
        })}
      </ul>
      <Alert message={error} />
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
    return <EmptyState title="Pick a version to download or ship it." className="py-8" />;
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
    <div className="@container stagger flex min-w-0 flex-col gap-4">
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <p className="title-card">Ship version {String(version.version.number)}</p>
        <p className="text-xs text-text-subtle">
          output <code className="font-mono">{shortHash(version.version.outputHash)}</code>
        </p>
      </div>

      <Section
        id={`${ids}-download`}
        title="Download or open elsewhere"
        description={SHIP_PANEL_COPY.zip}
      >
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className="btn btn-primary btn-sm"
            disabled={exportState.busy !== null}
            onClick={() => {
              setExportState({ busy: "zip", message: null });
              void downloadZip(projectId, versionId).then((result) => {
                setExportState({ busy: null, message: result.ok ? null : result.message });
              });
            }}
          >
            {exportState.busy === "zip" ? "Preparing…" : "Download zip"}
          </button>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            disabled={exportState.busy !== null}
            onClick={() => {
              setExportState({ busy: "stackblitz", message: null });
              void stackblitzFields(projectId, versionId).then((result) => {
                setExportState({ busy: null, message: result.ok ? null : result.message });
                if (result.ok) submitStackBlitz(result.data);
              });
            }}
          >
            {exportState.busy === "stackblitz" ? "Opening…" : "Open in StackBlitz"}
          </button>
        </div>
        <p className="field-hint text-pretty">{SHIP_PANEL_COPY.stackblitz}</p>
        <Alert message={exportState.message} />
      </Section>

      {sharing && publicLinks && project.publications.length > 0 ? (
        <Section
          id={`${ids}-earlier`}
          title="Earlier share links"
          description="Links made before public links existed. They stay live until they expire or you take them down."
        >
          <LiveLinks projectId={projectId} publications={project.publications} origin={origin} />
        </Section>
      ) : null}

      {sharing && !publicLinks ? (
        <Section id={`${ids}-share`} title="Share link" description={SHIP_PANEL_COPY.shareIntro}>
          {!connected ? (
            <GithubNotice text={STUDIO_COPY.shareNeedsGithub} />
          ) : (
            <>
              <div className="flex min-w-0 flex-col gap-3 @md:flex-row @md:items-end">
                <label className="flex min-w-0 flex-col gap-1.5 @md:w-40">
                  <span className="field-label">Expires after</span>
                  <select
                    value={days}
                    onChange={(event) => {
                      setDays(Number(event.target.value));
                    }}
                    className="field"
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
                  className="btn btn-secondary self-start @md:self-auto"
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
              <p className="field-hint text-pretty">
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
          <Alert message={share.error} />
          <LiveLinks projectId={projectId} publications={project.publications} origin={origin} />
        </Section>
      ) : null}

      {publicLinks ? (
        <Section id={`${ids}-public`} title="Public link">
          <PublicLinkPanel projectId={projectId} versionId={versionId} />
        </Section>
      ) : null}

      {embeds ? (
        <Section id={`${ids}-embed`} title={EMBED_PANEL_COPY.title}>
          <EmbedPanel projectId={projectId} versionId={scaffold ? null : versionId} kind="static" />
        </Section>
      ) : null}

      {pullRequests ? (
        <Section id={`${ids}-pull`} title="Pull request" description={SHIP_PANEL_COPY.pullIntro}>
          {!connected ? (
            <GithubNotice text={SHIP_PANEL_COPY.pullNeedsGithub} />
          ) : (
            <form
              className="grid min-w-0 grid-cols-1 gap-3 @md:grid-cols-2"
              onSubmit={(event) => {
                event.preventDefault();
                begin("pull_request");
              }}
            >
              <label className="flex min-w-0 flex-col gap-1.5 @md:col-span-2">
                <span className="field-label">Repository (owner/name)</span>
                <input
                  value={repo}
                  required
                  pattern="[A-Za-z0-9][A-Za-z0-9-]{0,38}/[\w.\-]{1,100}"
                  placeholder="octocat/my-site"
                  autoComplete="off"
                  onChange={(event) => {
                    setRepo(event.target.value);
                  }}
                  className="field font-mono"
                />
              </label>
              <label className="flex min-w-0 flex-col gap-1.5">
                <span className="field-label">Base branch (default branch if empty)</span>
                <input
                  value={base}
                  placeholder="main"
                  autoComplete="off"
                  onChange={(event) => {
                    setBase(event.target.value);
                  }}
                  className="field font-mono"
                />
              </label>
              <label className="flex min-w-0 flex-col gap-1.5">
                <span className="field-label">Directory (never .github)</span>
                <input
                  value={directory}
                  autoComplete="off"
                  onChange={(event) => {
                    setDirectory(event.target.value);
                  }}
                  className="field font-mono"
                />
              </label>
              <button
                type="submit"
                className="btn btn-secondary btn-sm self-start justify-self-start @md:col-span-2"
                disabled={scaffold || starting !== null}
              >
                {starting === "pull_request" ? "Starting…" : "Review and open a pull request"}
              </button>
            </form>
          )}
          {pull.view === null ? null : (
            <ShipRunCard view={pull.view} busy={pull.busy} onDecide={pull.decide} origin={origin} />
          )}
          <Alert message={pull.error} />
        </Section>
      ) : null}

      <Alert message={startError} />
    </div>
  );
}
