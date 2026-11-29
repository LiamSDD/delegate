"use client";

import { STUDIO_COPY, sharePath } from "@delegate/studio";
import { Check, CircleSlash, Copy, ExternalLink, ShieldCheck, X } from "lucide-react";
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

export type StepState = "done" | "current" | "waiting" | "stopped";

export function StepTrack({
  label,
  steps,
}: {
  label: string;
  steps: readonly { label: string; state: StepState }[];
}) {
  return (
    <ol aria-label={label} className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1.5">
      {steps.map((step, index) => (
        <li
          key={step.label}
          aria-current={step.state === "current" ? "step" : undefined}
          className="flex min-w-0 items-center gap-2"
        >
          {index === 0 ? null : (
            <span
              aria-hidden="true"
              className={cn(
                "h-px w-3 shrink-0 @sm:w-5",
                step.state === "waiting" ? "bg-border-strong" : "bg-text-subtle",
              )}
            />
          )}
          <span
            aria-hidden="true"
            className={cn(
              "flex size-5 shrink-0 items-center justify-center rounded-sm text-2xs font-medium tabular",
              step.state === "done" && "bg-ink text-ink-fg",
              step.state === "current" &&
                "bg-accent-soft text-accent shadow-[inset_0_0_0_1px_var(--accent)]",
              step.state === "waiting" &&
                "bg-surface-2 text-text-subtle shadow-[inset_0_0_0_1px_var(--border)]",
              step.state === "stopped" && "bg-danger-soft text-danger",
            )}
          >
            {step.state === "done" ? (
              <Check className="size-3" />
            ) : step.state === "stopped" ? (
              <X className="size-3" />
            ) : (
              index + 1
            )}
          </span>
          <span
            className={cn(
              "text-xs whitespace-nowrap",
              step.state === "waiting" ? "text-text-subtle" : "text-text",
              step.state === "current" && "font-medium",
            )}
          >
            {step.label}
            <span className="sr-only">
              {step.state === "done"
                ? " (done)"
                : step.state === "current"
                  ? " (in progress)"
                  : step.state === "stopped"
                    ? " (stopped)"
                    : ""}
            </span>
          </span>
        </li>
      ))}
    </ol>
  );
}

const SHIP_STEPS: Partial<Record<ShipRunState, readonly [StepState, StepState, StepState]>> = {
  checking: ["current", "waiting", "waiting"],
  awaiting_approval: ["done", "current", "waiting"],
  shipping: ["done", "done", "current"],
  published: ["done", "done", "done"],
  pull_request_opened: ["done", "done", "done"],
  rejected: ["done", "stopped", "waiting"],
  blocked: ["stopped", "waiting", "waiting"],
};

function Progress({ text }: { text: string }) {
  return (
    <p role="status" className="flex items-start gap-2 text-sm text-text-muted text-pretty">
      <span
        aria-hidden="true"
        className="mt-2 size-1.5 shrink-0 rounded-full bg-accent motion-safe:animate-pulse"
      />
      {text}
    </p>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex min-w-0 items-baseline justify-between gap-3 px-3 py-1.5">
      <dt className="shrink-0 text-xs text-text-muted">{label}</dt>
      <dd className="min-w-0 truncate text-right text-xs text-text">{children}</dd>
    </div>
  );
}

function Hash({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex min-w-0 items-baseline justify-between gap-3 px-3 py-1.5">
      <dt className="shrink-0 text-xs text-text-muted">{label}</dt>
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
    <ul
      aria-label="Publish gate findings"
      className="flex min-w-0 flex-col divide-y divide-border rounded-lg border border-border bg-surface"
    >
      {findings.slice(0, 12).map((finding, index) => (
        <li key={`${finding.rule}-${String(index)}`} className="min-w-0 px-3 py-2 text-sm">
          <span
            className={cn(
              "font-medium",
              finding.severity === "block" ? "text-danger" : "text-warning",
            )}
          >
            {PUBLISH_RULE_LABELS[finding.rule]}
          </span>
          {finding.pageId === undefined ? null : (
            <span className="break-all text-text-subtle">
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
    <div className="flex min-w-0 animate-fade-in flex-col gap-3 rounded-lg border border-warning/30 bg-warning-soft p-3">
      <div className="flex min-w-0 flex-col gap-1">
        <p className="text-sm font-medium break-words text-text">{request.title}</p>
        <p className="text-sm text-text-muted text-pretty">{view.consent}</p>
      </div>
      <dl className="flex min-w-0 flex-col divide-y divide-border rounded-md border border-border bg-surface">
        <Row label="Files">
          <span className="tabular">
            {String(request.files)} files · {formatBytes(request.bytes)}
          </span>
        </Row>
        {share && request.expiresAt !== undefined ? (
          <Row label="Expires">{expiryDate(request.expiresAt)}</Row>
        ) : null}
        {!share && request.repo !== undefined ? (
          <Row label="Repository">
            <span className="font-mono">
              {request.repo} · {request.branch ?? ""} → {request.base ?? ""}
            </span>
          </Row>
        ) : null}
        <Hash label="Spec hash" value={request.specHash} />
        <Hash label="Output hash" value={request.outputHash} />
        <Row label="Kit">
          <span className="font-mono">{request.kitVersion}</span>
        </Row>
      </dl>
      {view.verdict === null ? null : (
        <p className="flex items-start gap-2 text-xs text-text-muted text-pretty">
          <ShieldCheck className="mt-0.5 size-3.5 shrink-0 text-success" aria-hidden="true" />
          <span className="min-w-0 break-words">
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
  const steps = SHIP_STEPS[view.state];
  return (
    <div
      className="@container flex min-w-0 flex-col gap-3 rounded-lg border border-border p-3"
      aria-live="polite"
    >
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
        <span className={cn("badge", TONE_BADGE[state.tone])}>{state.label}</span>
        <span className="text-2xs text-text-subtle">
          run <code className="font-mono">{view.runId.slice(0, 8)}</code>
        </span>
      </div>
      {steps === undefined ? null : (
        <StepTrack
          label="Ship steps"
          steps={[
            { label: "Check", state: steps[0] },
            { label: "Approve", state: steps[1] },
            { label: view.target === "share" ? "Publish" : "Open PR", state: steps[2] },
          ]}
        />
      )}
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
        <div className="flex min-w-0 animate-fade-in flex-col gap-3 rounded-lg border border-success/30 bg-success-soft p-3">
          <p className="text-sm font-medium text-text">
            Unlisted link, {linkExpiry(publication.expiresAt, now).toLowerCase()}
          </p>
          <div className="flex h-9 min-w-0 items-center gap-2 rounded-md border border-border bg-surface pr-1 pl-3">
            <a
              href={sharePath(publication.slug)}
              target="_blank"
              rel="noopener noreferrer"
              className="min-w-0 flex-1 truncate font-mono text-xs text-text underline-offset-4 hover:underline"
            >
              {`${origin}${sharePath(publication.slug)}`}
            </a>
            <CopyLink url={`${origin}${sharePath(publication.slug)}`} />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <a
              href={sharePath(publication.slug)}
              target="_blank"
              rel="noopener noreferrer"
              className="btn btn-secondary btn-sm"
            >
              Open
              <ExternalLink aria-hidden="true" />
            </a>
          </div>
          <p className="field-hint text-pretty">{STUDIO_COPY.shareReports}</p>
        </div>
      ) : null}
      {view.state === "pull_request_opened" && pull !== undefined ? (
        <div className="flex min-w-0 animate-fade-in flex-col gap-3 rounded-lg border border-success/30 bg-success-soft p-3">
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
            <ExternalLink aria-hidden="true" />
          </a>
        </div>
      ) : null}
      {view.state === "blocked" ? (
        <div className="flex min-w-0 animate-fade-in flex-col gap-2">
          <p className="flex items-start gap-2 text-sm text-text">
            <CircleSlash className="mt-0.5 size-4 shrink-0 text-danger" aria-hidden="true" />
            <span className="min-w-0 break-words">
              {view.result?.reason ?? "The publish gate blocked these bytes."}
            </span>
          </p>
          <Findings view={view} />
        </div>
      ) : null}
      {view.state === "rejected" || view.state === "not_authorised" ? (
        <p className="text-sm text-text-muted text-pretty">
          {view.result?.reason ?? "Nothing was shipped."}
        </p>
      ) : null}
      {view.state === "failed" ? (
        <p
          role="alert"
          className="animate-fade-in rounded-lg border border-danger/30 bg-danger-soft px-3 py-2 text-sm break-words text-danger"
        >
          {view.error?.message ?? "The ship run failed. Nothing was shipped."}
        </p>
      ) : null}
    </div>
  );
}
