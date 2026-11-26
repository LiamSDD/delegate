"use client";

import { STUDIO_COPY, sharePath } from "@delegate/studio";
import {
  Check,
  CircleSlash,
  Copy,
  ExternalLink,
  GitPullRequest,
  Link2,
  Loader2,
  ShieldCheck,
  X,
} from "lucide-react";
import { useState } from "react";

import { formatBytes, shortHash } from "@/lib/studio/labels";
import { expiryDate, linkExpiry, PUBLISH_RULE_LABELS } from "@/lib/studio-ship/labels";
import type { ShipRunState, ShipRunView } from "@/lib/studio-ship/run-view";
import { cn } from "@/lib/utils";

import { actionButton, Chip, primaryButton, type Tone, useNow } from "../run/primitives";

const STATE_LABELS: Record<ShipRunState, { label: string; tone: Tone }> = {
  checking: { label: "Rebuilding and checking", tone: "accent" },
  awaiting_approval: { label: "Waiting for your approval", tone: "warning" },
  shipping: { label: "Shipping the approved bytes", tone: "accent" },
  published: { label: "Live", tone: "success" },
  pull_request_opened: { label: "Pull request opened", tone: "success" },
  rejected: { label: "Not shipped", tone: "neutral" },
  blocked: { label: "Blocked by the publish gate", tone: "danger" },
  not_authorised: { label: "Not allowed here", tone: "neutral" },
  failed: { label: "Not shipped", tone: "danger" },
};

export function shipStateLabel(state: ShipRunState) {
  return STATE_LABELS[state];
}

function Progress({ text }: { text: string }) {
  return (
    <p role="status" className="flex items-center gap-2 text-sm text-text-muted">
      <Loader2 className="size-4 animate-spin motion-reduce:animate-none" aria-hidden="true" />
      {text}
    </p>
  );
}

function Hash({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <dt className="text-xs text-text-muted">{label}</dt>
      <dd className="font-mono text-xs text-text tabular" title={value}>
        {shortHash(value)}
      </dd>
    </div>
  );
}

function Findings({ view }: { view: ShipRunView }) {
  const findings = view.verdict?.findings ?? [];
  if (findings.length === 0) return null;
  return (
    <ul aria-label="Publish gate findings" className="flex flex-col gap-1.5">
      {findings.slice(0, 12).map((finding, index) => (
        <li
          key={`${finding.rule}-${String(index)}`}
          className="rounded-md border border-border bg-surface px-2.5 py-1.5 text-sm"
        >
          <span
            className={cn(
              "font-medium",
              finding.severity === "block" ? "text-danger" : "text-warning",
            )}
          >
            {PUBLISH_RULE_LABELS[finding.rule]}
          </span>
          {finding.pageId === undefined ? null : (
            <span className="text-text-subtle">
              {" "}
              · {finding.pageId}
              {finding.blockId === undefined ? "" : ` / ${finding.blockId}`}
            </span>
          )}
          <p className="text-xs text-text-muted">{finding.detail}</p>
        </li>
      ))}
    </ul>
  );
}

function ApprovalCard({
  view,
  busy,
  onDecide,
}: {
  view: ShipRunView;
  busy: boolean;
  onDecide: (decision: "approved" | "rejected") => void;
}) {
  const request = view.request;
  if (request === null) return null;
  const share = request.target === "share";
  return (
    <div className="flex flex-col gap-3 rounded-lg border border-warning/40 bg-warning-soft/40 p-3">
      <div className="flex flex-col gap-1">
        <p className="text-sm font-medium text-text">{request.title}</p>
        <p className="text-sm text-text-muted">{view.consent}</p>
      </div>
      <dl className="flex flex-col gap-1 rounded-md border border-border bg-surface px-2.5 py-2">
        <div className="flex items-baseline justify-between gap-3">
          <dt className="text-xs text-text-muted">Files</dt>
          <dd className="text-xs text-text tabular">
            {String(request.files)} files · {formatBytes(request.bytes)}
          </dd>
        </div>
        {share && request.expiresAt !== undefined ? (
          <div className="flex items-baseline justify-between gap-3">
            <dt className="text-xs text-text-muted">Expires</dt>
            <dd className="text-xs text-text">{expiryDate(request.expiresAt)}</dd>
          </div>
        ) : null}
        {!share && request.repo !== undefined ? (
          <div className="flex items-baseline justify-between gap-3">
            <dt className="text-xs text-text-muted">Repository</dt>
            <dd className="truncate font-mono text-xs text-text">
              {request.repo} · {request.branch ?? ""} → {request.base ?? ""}
            </dd>
          </div>
        ) : null}
        <Hash label="Spec hash" value={request.specHash} />
        <Hash label="Output hash" value={request.outputHash} />
        <div className="flex items-baseline justify-between gap-3">
          <dt className="text-xs text-text-muted">Kit</dt>
          <dd className="font-mono text-xs text-text">{request.kitVersion}</dd>
        </div>
      </dl>
      {view.verdict === null ? null : (
        <p className="flex items-start gap-2 text-xs text-text-muted">
          <ShieldCheck className="mt-0.5 size-3.5 shrink-0 text-success" aria-hidden="true" />
          <span>
            Checks {view.verdict.checks.gate === "pass" ? "pass" : "fail"} on these exact bytes (
            {String(view.verdict.checks.summary.passed)} passed,{" "}
            {String(view.verdict.checks.summary.warned)} warnings). The publish gate allowed them
            {view.verdict.outboundHosts.length === 0
              ? "; they link to no other site."
              : `; they link to ${view.verdict.outboundHosts.slice(0, 4).join(", ")}${view.verdict.outboundHosts.length > 4 ? " and more" : ""}.`}
          </span>
        </p>
      )}
      <Findings view={view} />
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className={primaryButton}
          disabled={busy}
          onClick={() => {
            onDecide("approved");
          }}
        >
          <Check className="size-3.5" aria-hidden="true" />
          {share ? "Approve and publish" : "Approve and open the pull request"}
        </button>
        <button
          type="button"
          className={actionButton}
          disabled={busy}
          onClick={() => {
            onDecide("rejected");
          }}
        >
          <X className="size-3.5" aria-hidden="true" />
          Do not ship
        </button>
      </div>
    </div>
  );
}

function CopyLink({ url }: { url: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      className={actionButton}
      onClick={() => {
        void navigator.clipboard.writeText(url).then(() => {
          setCopied(true);
          setTimeout(() => {
            setCopied(false);
          }, 1_500);
        });
      }}
    >
      {copied ? (
        <Check className="size-3.5" aria-hidden="true" />
      ) : (
        <Copy className="size-3.5" aria-hidden="true" />
      )}
      {copied ? "Copied" : "Copy link"}
    </button>
  );
}

export function ShipRunCard({
  view,
  busy,
  onDecide,
  origin,
}: {
  view: ShipRunView;
  busy: boolean;
  onDecide: (decision: "approved" | "rejected") => void;
  origin: string;
}) {
  const now = useNow(view.state === "published", 60_000);
  const state = STATE_LABELS[view.state];
  const publication = view.result?.publication;
  const pull = view.result?.pullRequest;
  return (
    <div className="flex flex-col gap-3" aria-live="polite">
      <div className="flex items-center gap-2">
        <Chip tone={state.tone}>{state.label}</Chip>
        <span className="font-mono text-2xs text-text-subtle">run {view.runId.slice(0, 8)}</span>
      </div>
      {view.state === "checking" ? (
        <Progress text="Rebuilding this version, running the checks and the publish gate, and pinning every file by SHA-256." />
      ) : null}
      {view.state === "awaiting_approval" ? (
        <ApprovalCard view={view} busy={busy} onDecide={onDecide} />
      ) : null}
      {view.state === "shipping" ? (
        <Progress
          text={
            view.target === "share"
              ? "Approved. Rebuilding once more and publishing exactly the approved bytes."
              : "Approved. Building the commit from the pinned bytes and opening the pull request."
          }
        />
      ) : null}
      {view.state === "published" && publication !== undefined ? (
        <div className="flex flex-col gap-2 rounded-lg border border-success/30 bg-success-soft/40 p-3">
          <p className="flex items-center gap-2 text-sm font-medium">
            <Link2 className="size-4 text-success" aria-hidden="true" />
            Unlisted link, {linkExpiry(publication.expiresAt, now).toLowerCase()}
          </p>
          <a
            href={sharePath(publication.slug)}
            target="_blank"
            rel="noopener noreferrer"
            className="truncate font-mono text-sm text-accent underline-offset-4 hover:underline"
          >
            {`${origin}${sharePath(publication.slug)}`}
          </a>
          <div className="flex flex-wrap gap-2">
            <CopyLink url={`${origin}${sharePath(publication.slug)}`} />
            <a
              href={sharePath(publication.slug)}
              target="_blank"
              rel="noopener noreferrer"
              className={actionButton}
            >
              Open
              <ExternalLink className="size-3.5" aria-hidden="true" />
            </a>
          </div>
          <p className="text-xs text-text-muted">{STUDIO_COPY.shareReports}</p>
        </div>
      ) : null}
      {view.state === "pull_request_opened" && pull !== undefined ? (
        <div className="flex flex-col gap-2 rounded-lg border border-success/30 bg-success-soft/40 p-3">
          <p className="flex items-center gap-2 text-sm font-medium">
            <GitPullRequest className="size-4 text-success" aria-hidden="true" />
            Pull request #{String(pull.number)} on {pull.repo}
          </p>
          <p className="font-mono text-xs text-text-muted">
            {pull.branch} → {pull.base} · commit {pull.commitSha.slice(0, 7)}
          </p>
          <a href={pull.url} target="_blank" rel="noopener noreferrer" className={actionButton}>
            Open on GitHub
            <ExternalLink className="size-3.5" aria-hidden="true" />
          </a>
        </div>
      ) : null}
      {view.state === "blocked" ? (
        <div className="flex flex-col gap-2">
          <p className="flex items-start gap-2 text-sm">
            <CircleSlash className="mt-0.5 size-4 shrink-0 text-danger" aria-hidden="true" />
            <span>{view.result?.reason ?? "The publish gate blocked these bytes."}</span>
          </p>
          <Findings view={view} />
        </div>
      ) : null}
      {view.state === "rejected" || view.state === "not_authorised" ? (
        <p className="text-sm text-text-muted">{view.result?.reason ?? "Nothing was shipped."}</p>
      ) : null}
      {view.state === "failed" ? (
        <p role="alert" className="text-sm text-danger">
          {view.error?.message ?? "The ship run failed. Nothing was shipped."}
        </p>
      ) : null}
    </div>
  );
}
