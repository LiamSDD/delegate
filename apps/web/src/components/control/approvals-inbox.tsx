"use client";

import { policyLabel } from "@delegate/policy/display";
import type { TestRunSummary } from "@delegate/runtime";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useId, useState } from "react";

import { missionLabel } from "@/lib/m2-contract";
import type {
  InboxItem,
  PlanInboxItem,
  ShipInboxItem,
  ToolInboxItem,
} from "@/server/control/inbox";

import { useClock } from "./clock";
import { formatSpan, plural, shortId } from "./format";
import { postJson, readErrorLines } from "./http";
import { inboxAction, type InboxDecision, runHref, SHIP_NEEDS_THE_DIFF } from "./inbox-actions";
import { EmptyState, Fact, textLink, toneBadge } from "./section";

const KIND = {
  plan: { label: "Plan" },
  ship: { label: "Ship" },
  tool: { label: "Connector tool call" },
} as const;

const URGENT_MS = 2 * 60_000;

export function prettyArguments(json: string): string {
  try {
    return JSON.stringify(JSON.parse(json) as unknown, null, 2);
  } catch {
    return json;
  }
}

function question(item: InboxItem): string {
  switch (item.kind) {
    case "plan":
      return `Run this plan of ${plural(item.steps.length, "step")}?`;
    case "ship":
      return item.mode === "pull_request"
        ? `Open a pull request on ${item.repo}?`
        : `Hand over the change to ${item.repo} as a patch?`;
    case "tool":
      return item.server === null ? `Run ${item.action}?` : `Run ${item.action} on ${item.server}?`;
  }
}

function PlanDetails({ item }: { item: PlanInboxItem }) {
  return (
    <div className="flex flex-col gap-2.5">
      <p className="text-sm text-text-muted">
        Approving here approves exactly these steps. To edit, reorder or switch steps off, open the
        run.
      </p>
      <ol className="card-muted flex flex-col divide-y divide-border">
        {item.steps.map((step, index) => (
          <li key={step.id} className="flex min-w-0 gap-3 px-3 py-2.5">
            <span className="mt-px flex size-5 shrink-0 items-center justify-center rounded-sm border border-border bg-surface text-2xs text-text-muted tabular">
              {index + 1}
            </span>
            <div className="flex min-w-0 flex-1 flex-col gap-1.5">
              <p className="text-sm break-words text-text">{step.objective}</p>
              <div className="flex flex-wrap items-center gap-1.5 text-xs text-text-subtle">
                <span className="badge">{step.role}</span>
                {step.capabilities.map((capability) => (
                  <span key={capability} className="badge badge-accent">
                    {capability}
                  </span>
                ))}
                <span className="min-w-0 break-all tabular">
                  <span className="font-mono">{step.id}</span>
                  {step.inputs.length === 0 ? "" : ` · after ${step.inputs.join(", ")}`} ·{" "}
                  {Math.round(step.budgetShare * 100)}% of budget
                </span>
              </div>
            </div>
          </li>
        ))}
      </ol>
    </div>
  );
}

function testResult(summary: TestRunSummary | null): string {
  if (summary === null) return "not recorded";
  if (summary.timedOut === true) return "timed out";
  if (summary.passed === null) return "no test command found";
  return summary.passed ? "passed" : `failed (exit ${String(summary.exitCode ?? "unknown")})`;
}

function ShipDetails({ item }: { item: ShipInboxItem }) {
  return (
    <div className="flex flex-col gap-3">
      {item.title === null ? null : <p className="text-sm break-words text-text">{item.title}</p>}
      {item.reason === null ? null : (
        <p className="text-sm break-words text-text-muted">{policyLabel(item.reason)}</p>
      )}
      <dl className="card-muted grid grid-cols-1 gap-x-6 gap-y-3 p-3 @md:grid-cols-2 @3xl:grid-cols-4">
        <Fact label="Repository">{item.repo}</Fact>
        <Fact label={item.mode === "pull_request" ? "Branch → base" : "Branch"}>
          {item.branch === null
            ? "not recorded"
            : item.mode === "pull_request" && item.base !== null
              ? `${item.branch} → ${item.base}`
              : item.branch}
        </Fact>
        <Fact label="Diff summary">
          {item.diffStat === null
            ? "not recorded"
            : `${plural(item.diffStat.files, "file")} · +${String(item.diffStat.additions)} −${String(item.diffStat.deletions)} lines`}
        </Fact>
        <Fact label="Tests before → after">
          {testResult(item.baseline)} → {testResult(item.after)}
        </Fact>
      </dl>
      <p className="rounded-md border border-dashed border-border-strong px-3 py-2 text-sm text-text-muted">
        This is a summary. {SHIP_NEEDS_THE_DIFF} Rejecting needs no diff, so it is offered here.
      </p>
    </div>
  );
}

function ToolDetails({ item }: { item: ToolInboxItem }) {
  return (
    <div className="flex flex-col gap-2.5">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="badge badge-warning">side effects</span>
        {item.capability === null ? null : (
          <span className="badge badge-accent">{item.capability}</span>
        )}
        {item.policyId === null ? null : (
          <span className="badge h-auto min-w-0 py-0.5 whitespace-normal break-all">
            policy {policyLabel(item.policyId)}
          </span>
        )}
        <span className="badge">full arguments, exactly as they will be sent</span>
      </div>
      <p className="font-mono text-xs break-all text-text-muted">{item.tool}</p>
      <pre
        tabIndex={0}
        aria-label={`Full arguments for ${item.action}`}
        className="code-block max-h-80 overflow-auto text-xs break-all whitespace-pre-wrap"
      >
        {prettyArguments(item.argsJson)}
      </pre>
      <p className="font-mono text-2xs break-all text-text-subtle">sha256 {item.argsSha256}</p>
      <p className="text-xs text-text-subtle">
        Approving sends this hash. If the arguments changed since this page read them, the server
        refuses and nothing runs.
      </p>
    </div>
  );
}

type Submission = "idle" | "approving" | "rejecting" | "sent";

function Item({ item, now }: { item: InboxItem; now: number }) {
  const router = useRouter();
  const headingId = useId();
  const [submission, setSubmission] = useState<Submission>("idle");
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState("");
  const [errors, setErrors] = useState<string[] | null>(null);
  const [sent, setSent] = useState<InboxDecision | null>(null);

  const leftMs = Date.parse(item.expiresAt) - now;
  const current: InboxItem = { ...item, expired: item.expired || leftMs <= 0 };
  const approve = inboxAction(current, "approved");
  const reject = inboxAction(current, "rejected", reason);
  const busy = submission !== "idle";
  const kind = KIND[item.kind];
  const name = item.target ?? shortId(item.runId);

  const send = async (decision: InboxDecision) => {
    const action = decision === "approved" ? approve : reject;
    if (action.via !== "request") return;
    setSubmission(decision === "approved" ? "approving" : "rejecting");
    setErrors(null);
    try {
      const response = await postJson(action.url, action.body);
      if (response.ok) {
        setSent(decision);
        setSubmission("sent");
        router.refresh();
        return;
      }
      setErrors(await readErrorLines(response));
      if (response.status === 409) router.refresh();
    } catch {
      setErrors(["Could not reach the server. Try again."]);
    }
    setSubmission("idle");
  };

  const deadlineTone = current.expired ? "danger" : leftMs <= URGENT_MS ? "warning" : "neutral";

  return (
    <li
      data-approval={item.kind}
      aria-labelledby={headingId}
      className="card @container flex min-w-0 flex-col overflow-hidden"
    >
      <div className="flex min-w-0 flex-col gap-4 p-4 @lg:p-5">
        <div className="flex min-w-0 flex-wrap items-start justify-between gap-x-4 gap-y-2">
          <div className="flex min-w-0 flex-1 basis-56 flex-col gap-1.5">
            <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs text-text-subtle">
              <span className="badge">{kind.label} approval</span>
              <span className="min-w-0">{missionLabel(item.mission)}</span>
            </div>
            <h3 id={headingId} className="text-base font-medium break-words text-text">
              {question(item)}
            </h3>
            <p className="text-sm text-text-muted">
              For{" "}
              <Link href={runHref(item.runId)} className={`${textLink} break-all`}>
                {name}
              </Link>
            </p>
          </div>
          <span className={`shrink-0 ${toneBadge(deadlineTone)}`}>
            {deadlineTone === "neutral" ? null : (
              <span aria-hidden="true" className="size-1.5 rounded-full bg-current" />
            )}
            {current.expired ? "Past its deadline" : `${formatSpan(leftMs)} left`}
          </span>
        </div>

        {item.kind === "plan" ? <PlanDetails item={item} /> : null}
        {item.kind === "ship" ? <ShipDetails item={item} /> : null}
        {item.kind === "tool" ? <ToolDetails item={item} /> : null}

        {errors === null ? null : (
          <ul
            role="alert"
            className="flex animate-fade-in flex-col gap-1 rounded-lg border border-danger/30 bg-danger-soft px-3 py-2 text-sm text-danger"
          >
            {errors.map((line) => (
              <li key={line} className="break-words">
                {line}
              </li>
            ))}
          </ul>
        )}

        {rejecting && reject.via === "request" && submission !== "sent" ? (
          <div className="flex animate-fade-in flex-col gap-1.5">
            <label htmlFor={`${headingId}-reason`} className="field-label">
              Reason{" "}
              <span className="font-normal text-text-muted">
                (optional, recorded in the run log)
              </span>
            </label>
            <input
              id={`${headingId}-reason`}
              value={reason}
              maxLength={500}
              disabled={busy}
              onChange={(event) => {
                setReason(event.target.value);
              }}
              className="field max-w-xl"
            />
          </div>
        ) : null}
      </div>

      <div className="flex min-w-0 flex-wrap items-center gap-2 border-t border-border bg-surface-2/50 px-4 py-3 @lg:px-5">
        {submission === "sent" ? (
          <p role="status" className="min-w-0 animate-fade-in text-sm text-text-muted">
            {sent === "approved" ? "Approved." : "Rejected."} The run picks the decision up within a
            few seconds.
          </p>
        ) : current.expired ? (
          <p className="min-w-0 flex-1 basis-48 text-sm text-text-muted">
            {approve.via === "run_page" ? approve.why : null}
          </p>
        ) : rejecting && reject.via === "request" ? (
          <>
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                void send("rejected");
              }}
              className="btn btn-danger btn-sm"
            >
              {submission === "rejecting" ? "Rejecting…" : "Confirm rejection"}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setRejecting(false);
              }}
              className="btn btn-ghost btn-sm"
            >
              Back
            </button>
          </>
        ) : (
          <>
            {approve.via === "request" ? (
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  void send("approved");
                }}
                className="btn btn-primary btn-sm"
              >
                {submission === "approving"
                  ? "Approving…"
                  : item.kind === "plan"
                    ? "Approve these steps"
                    : "Approve this call"}
              </button>
            ) : (
              <Link href={approve.href} className="btn btn-primary btn-sm">
                Review the full diff
              </Link>
            )}
            {reject.via === "request" ? (
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  setRejecting(true);
                }}
                className="btn btn-secondary btn-sm"
              >
                Reject
              </button>
            ) : null}
          </>
        )}
        <Link
          href={runHref(item.runId)}
          className="btn btn-ghost btn-sm ml-auto"
          aria-label={`Open run ${name}`}
        >
          Open run
        </Link>
      </div>
    </li>
  );
}

export function ApprovalsInbox({
  items,
  truncated,
  limit,
  renderedAt,
}: {
  items: InboxItem[];
  truncated: boolean;
  limit: number;
  renderedAt: number;
}) {
  const now = useClock(renderedAt);
  if (items.length === 0)
    return (
      <EmptyState title="Nothing is waiting for you">
        When a run asks before it acts, the request appears here with what it wants to do and the
        time left to answer: a plan before any agent starts, a connector tool call with its full
        arguments, or a change ready to ship with a summary of its diff.
      </EmptyState>
    );
  return (
    <div className="flex flex-col gap-3">
      <ol className="stagger flex flex-col gap-3">
        {items.map((item) => (
          <Item key={item.approvalRowId} item={item} now={now} />
        ))}
      </ol>
      <p className="text-xs text-text-subtle">
        Soonest deadline first. A request nobody answers in time is rejected by the run itself.
        {truncated ? ` Showing the ${String(limit)} most recent requests.` : ""}
      </p>
    </div>
  );
}
