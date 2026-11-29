import type { Metadata } from "next";
import Link from "next/link";

import { policyLabel } from "@delegate/policy/display";
import type { PolicyDecisionKind } from "@delegate/runtime";

import { missionLabel } from "@/lib/m2-contract";
import {
  AUDIT_PAGE_SIZE,
  listPolicyDecisions,
  parseDecisionFilter,
  POLICY_DECISIONS,
  type AuditListing,
} from "@/server/audit";
import { currentGuest } from "@/server/page-session";

export const metadata: Metadata = { title: "Audit log" };

const DECISION: Record<PolicyDecisionKind, { label: string; className: string }> = {
  allow: { label: "Allowed", className: "badge badge-success" },
  deny: { label: "Denied", className: "badge badge-danger" },
  require_approval: { label: "Needs approval", className: "badge badge-warning" },
};

const dateFormat = new Intl.DateTimeFormat("en-GB", {
  dateStyle: "medium",
  timeStyle: "medium",
  timeZone: "UTC",
});

function FilterLink({
  decision,
  active,
  count,
}: {
  decision: PolicyDecisionKind | undefined;
  active: boolean;
  count: number;
}) {
  return (
    <Link
      href={decision === undefined ? "/control/audit" : `/control/audit?decision=${decision}`}
      aria-current={active ? "page" : undefined}
      className="tab"
    >
      {decision === undefined ? "All" : DECISION[decision].label}
      <span className="text-xs text-text-subtle tabular">{count}</span>
    </Link>
  );
}

function Entries({ listing }: { listing: AuditListing }) {
  return (
    <div className="card overflow-x-auto">
      <table className="table-ui min-w-[52rem]">
        <caption className="sr-only">Policy decisions, newest first</caption>
        <thead>
          <tr>
            <th scope="col">Time (UTC)</th>
            <th scope="col">Decision</th>
            <th scope="col">Tool call</th>
            <th scope="col">Reason</th>
            <th scope="col">Run</th>
          </tr>
        </thead>
        <tbody>
          {listing.entries.map((entry) => {
            const decision = DECISION[entry.decision];
            return (
              <tr key={`${entry.runId}:${entry.seq}`}>
                <td className="text-xs whitespace-nowrap text-text-muted tabular">
                  <time dateTime={entry.at.toISOString()}>{dateFormat.format(entry.at)}</time>
                </td>
                <td>
                  <span className={decision.className}>{decision.label}</span>
                </td>
                <td>
                  <p className="font-mono text-xs break-all text-text">{entry.tool}</p>
                  <p className="mt-0.5 text-xs break-words text-text-subtle">
                    policy {policyLabel(entry.policyId)}
                  </p>
                  {entry.redactions > 0 ? (
                    <p className="mt-0.5 text-xs text-text-subtle tabular">
                      {entry.redactions} personal {entry.redactions === 1 ? "value" : "values"}{" "}
                      redacted
                    </p>
                  ) : null}
                </td>
                <td className="min-w-64 text-text-muted">{policyLabel(entry.reason)}</td>
                <td>
                  <Link
                    href={`/runs/${entry.runId}`}
                    className="text-sm font-medium break-all text-text transition-colors hover:text-accent"
                  >
                    {entry.target ?? entry.runId.slice(0, 8)}
                  </Link>
                  <p className="mt-0.5 text-xs text-text-subtle tabular">
                    {missionLabel(entry.mission)}
                    {entry.stepId === null ? "" : ` · step ${entry.stepId}`} · event #{entry.seq}
                  </p>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export default async function AuditPage({ searchParams }: PageProps<"/control/audit">) {
  const decision = parseDecisionFilter((await searchParams).decision);
  const guest = await currentGuest();
  const listing =
    guest === null
      ? null
      : await listPolicyDecisions(
          guest.app,
          guest.session,
          decision === undefined ? {} : { decision },
        );
  const total =
    listing === null ? 0 : POLICY_DECISIONS.reduce((sum, kind) => sum + listing.counts[kind], 0);

  return (
    <div className="page flex flex-col gap-6 py-8 sm:py-10">
      <header className="flex flex-col gap-3">
        <p className="eyebrow">
          <Link href="/control" className="transition-colors hover:text-text">
            Mission Control
          </Link>{" "}
          <span aria-hidden="true">/</span> Audit log
        </p>
        <h1 className="font-serif text-display-sm tracking-display text-balance">
          Every policy decision, newest first
        </h1>
        <p className="max-w-2xl text-md text-text-muted text-pretty">
          The policy engine evaluates each tool call before it runs. These are its decisions for
          your workspace, read from the append-only run event log, with the run each one belongs to.
        </p>
      </header>

      {listing === null || total === 0 ? (
        <div className="flex flex-col items-start gap-1 rounded-lg border border-dashed border-border-strong px-4 py-6">
          <h2 className="text-sm font-medium text-text">No policy decisions yet</h2>
          <p className="max-w-2xl text-sm text-text-muted">
            Decisions appear here as soon as a run in this workspace calls a tool. Start a run from
            the home page, then come back.
          </p>
          <Link href="/?focus=mission" className="btn btn-secondary btn-sm mt-3">
            Start a run
          </Link>
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          <nav aria-label="Filter by decision" className="flex flex-wrap items-center gap-1">
            <FilterLink decision={undefined} active={decision === undefined} count={total} />
            {POLICY_DECISIONS.map((kind) => (
              <FilterLink
                key={kind}
                decision={kind}
                active={decision === kind}
                count={listing.counts[kind]}
              />
            ))}
          </nav>
          {listing.entries.length === 0 ? (
            <p className="rounded-lg border border-dashed border-border-strong px-4 py-6 text-sm text-text-muted">
              No {decision === undefined ? "" : DECISION[decision].label.toLowerCase()} decisions in
              this workspace.
            </p>
          ) : (
            <Entries listing={listing} />
          )}
          {listing.entries.length === AUDIT_PAGE_SIZE ? (
            <p className="text-xs text-text-subtle">Showing the newest {AUDIT_PAGE_SIZE}.</p>
          ) : null}
        </div>
      )}
    </div>
  );
}
