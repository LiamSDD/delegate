"use client";

import { STUDIO_COPY, sharePath } from "@delegate/studio";
import { Check, CircleSlash, Copy, ShieldCheck } from "lucide-react";
import { useState } from "react";

import { formatBytes, shortHash } from "@/lib/studio/labels";
import { expiryDate, linkExpiry, PUBLISH_RULE_LABELS } from "@/lib/studio-ship/labels";
import type { ShipRunState, ShipRunView } from "@/lib/studio-ship/run-view";
import { cn } from "@/lib/utils";

import { type Tone, useNow } from "../run/primitives";

const TONE_BADGE: Record<Tone, string> = {
  neutral: "",
  accent: "badge-accent",
  success: "badge-success",
  warning: "badge-warning",
  danger: "badge-danger",
};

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
    <p role="status" className="flex items-start gap-2 text-sm text-text-muted">
      <span
        aria-hidden="true"
        className="mt-2 size-1.5 shrink-0 rounded-full bg-accent motion-safe:animate-pulse"
      />
      {text}
    </p>
  );
}

function Hash({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <dt className="text-xs text-text-muted">{label}</dt>
      <dd className="font-mono text-xs text-text" title={value}>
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
          className="rounded-md border border-border bg-surface px-3 py-2 text-sm"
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
          <p className="text-xs break-words text-text-muted">{finding.detail}</p>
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
    <div className="flex min-w-0 flex-col gap-3 rounded-lg border border-warning/30 bg-warning-soft p-3">
      <div className="flex flex-col gap-1">
        <p className="text-sm font-medium text-text">{request.title}</p>
        <p className="text-sm text-text-muted">{view.consent}</p>
      </div>
      <dl className="flex flex-col gap-1 rounded-md border border-border bg-surface px-3 py-2">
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
            <dd className="min-w-0 truncate font-mono text-xs text-text">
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
          className="btn btn-primary btn-sm"
          disabled={busy}
          onClick={() => {
            onDecide("approved");
          }}
        >
          {share ? "Approve and publish" : "Approve and open the pull request"}
        </button>
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          disabled={busy}
          onClick={() => {
            onDecide("rejected");
          }}
        >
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
      className="btn btn-ghost btn-xs"
      onClick={() => {
        void navigator.clipboard.writeText(url).then(() => {
          setCopied(true);
          setTimeout(() => {
            setCopied(false);
          }, 1_500);
        });
      }}
    >
      {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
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
    <div className="flex min-w-0 flex-col gap-3" aria-live="polite">
      <div className="flex items-center gap-2">
        <span className={cn("badge", TONE_BADGE[state.tone])}>{state.label}</span>
        <span className="text-2xs text-text-subtle">
          run <code className="font-mono">{view.runId.slice(0, 8)}</code>
        </span>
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
        <div className="flex min-w-0 flex-col gap-3 rounded-lg border border-success/30 bg-success-soft p-3">
          <p className="text-sm font-medium text-text">
            Unlisted link, {linkExpiry(publication.expiresAt, now).toLowerCase()}
          </p>
          <div className="flex min-w-0 items-center gap-2 rounded-md border border-border bg-surface-2 py-1 pr-1 pl-3">
            <a
              href={sharePath(publication.slug)}
              target="_blank"
              rel="noopener noreferrer"
              className="min-w-0 flex-1 truncate py-0.5 font-mono text-xs text-text underline-offset-4 hover:underline"
            >
              {`${origin}${sharePath(publication.slug)}`}
            </a>
            <CopyLink url={`${origin}${sharePath(publication.slug)}`} />
          </div>
          <div className="flex flex-wrap gap-2">
            <a
              href={sharePath(publication.slug)}
              target="_blank"
              rel="noopener noreferrer"
              className="btn btn-secondary btn-sm"
            >
              Open
            </a>
          </div>
          <p className="field-hint">{STUDIO_COPY.shareReports}</p>
        </div>
      ) : null}
      {view.state === "pull_request_opened" && pull !== undefined ? (
        <div className="flex min-w-0 flex-col gap-3 rounded-lg border border-success/30 bg-success-soft p-3">
          <div className="flex min-w-0 flex-col gap-1">
            <p className="text-sm font-medium break-words text-text">
              Pull request #{String(pull.number)} on {pull.repo}
            </p>
            <p className="font-mono text-xs break-all text-text-muted">
              {pull.branch} → {pull.base} · commit {pull.commitSha.slice(0, 7)}
            </p>
          </div>
          <a
            href={pull.url}
            target="_blank"
            rel="noopener noreferrer"
            className="btn btn-secondary btn-sm self-start"
          >
            Open on GitHub
          </a>
        </div>
      ) : null}
      {view.state === "blocked" ? (
        <div className="flex flex-col gap-2">
          <p className="flex items-start gap-2 text-sm text-text">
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
        <p
          role="alert"
          className="rounded-lg border border-danger/30 bg-danger-soft px-3 py-2 text-sm text-danger"
        >
          {view.error?.message ?? "The ship run failed. Nothing was shipped."}
        </p>
      ) : null}
    </div>
  );
}
