import { policyLabel } from "@delegate/policy/display";
import type { PolicyDecisionKind } from "@delegate/runtime";
import Link from "next/link";

import type { Tone } from "@/components/run/primitives";
import { missionLabel } from "@/lib/m2-contract";
import type { AuditListing } from "@/server/audit";

import { formatCount, shortId, utcDateTime } from "./format";
import { EmptyState, toneBadge } from "./section";

const DECISION: Record<PolicyDecisionKind, { label: string; tone: Tone }> = {
  allow: { label: "Allowed", tone: "success" },
  deny: { label: "Denied", tone: "danger" },
  require_approval: { label: "Needs approval", tone: "warning" },
};

export function AuditLink() {
  return (
    <Link href="/control/audit" className="btn btn-secondary btn-sm">
      Open the audit log
    </Link>
  );
}

export function RecentDecisions({ decisions }: { decisions: AuditListing }) {
  const total = decisions.counts.allow + decisions.counts.deny + decisions.counts.require_approval;
  if (decisions.entries.length === 0)
    return (
      <EmptyState title="No policy decisions yet">
        The policy engine checks every tool call before it runs. Its newest decisions for this
        workspace appear here, each with the tool, the policy that decided and the run it belongs
        to.
      </EmptyState>
    );
  return (
    <div className="flex flex-col gap-3">
      <ol className="card flex flex-col">
        {decisions.entries.map((entry) => {
          const decision = DECISION[entry.decision];
          return (
            <li
              key={`${entry.runId}:${String(entry.seq)}`}
              className="flex min-w-0 flex-col gap-1 border-b border-border px-4 py-3 last:border-b-0"
            >
              <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
                <span className={toneBadge(decision.tone)}>{decision.label}</span>
                <span className="min-w-0 font-mono text-xs break-all text-text">{entry.tool}</span>
                <time
                  dateTime={entry.at.toISOString()}
                  className="text-xs text-text-subtle tabular sm:ml-auto"
                >
                  {utcDateTime.format(entry.at)} UTC
                </time>
              </div>
              <p className="text-sm break-words text-text-muted">{policyLabel(entry.reason)}</p>
              <p className="text-xs break-words text-text-subtle">
                policy {policyLabel(entry.policyId)} · {missionLabel(entry.mission)} ·{" "}
                <Link
                  href={`/runs/${entry.runId}`}
                  className="text-text-muted underline decoration-border-strong underline-offset-2 transition-colors hover:text-accent hover:decoration-accent"
                >
                  {entry.target ?? shortId(entry.runId)}
                </Link>
              </p>
            </li>
          );
        })}
      </ol>
      <p className="text-xs text-text-subtle">
        The newest {formatCount(decisions.entries.length)} of {formatCount(total)} decisions:{" "}
        {formatCount(decisions.counts.allow)} allowed, {formatCount(decisions.counts.deny)} denied,{" "}
        {formatCount(decisions.counts.require_approval)} sent for approval.
      </p>
    </div>
  );
}
