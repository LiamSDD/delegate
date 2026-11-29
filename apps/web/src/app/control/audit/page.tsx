import type { Metadata } from "next";
import Link from "next/link";

import { policyLabel } from "@delegate/policy/display";
import type { PolicyDecisionKind } from "@delegate/runtime";

import { EmptyState, PageHeader, PageShell } from "@/components/ui/page";
import { missionLabel } from "@/lib/m2-contract";
import {
  AUDIT_PAGE_SIZE,
  listPolicyDecisions,
  parseDecisionFilter,
  POLICY_DECISIONS,
  type AuditListing,
} from "@/server/audit";
import { currentGuest } from "@/server/page-session";
import { NEW_RUN_HREF } from "@/lib/runs/new-run";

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
      <span className="rounded-sm bg-surface-3 px-1.5 text-2xs text-text-muted tabular">
        {count}
      </span>
    </Link>
  );
}

const NARROW_CELL = "@max-4xl:border-0 @max-4xl:p-0";

function Entries({ listing }: { listing: AuditListing }) {
  return (
    <div className="table-wrap @max-4xl:overflow-visible @max-4xl:rounded-none @max-4xl:border-0 @max-4xl:bg-transparent @max-4xl:shadow-none">
      <table className="table-ui @max-4xl:block">
        <caption className="sr-only">Policy decisions, newest first</caption>
        <thead className="@max-4xl:hidden">
          <tr>
            <th scope="col">Time (UTC)</th>
            <th scope="col">Decision</th>
            <th scope="col">Tool call</th>
            <th scope="col">Reason</th>
            <th scope="col">Run</th>
          </tr>
        </thead>
        <tbody className="@max-4xl:flex @max-4xl:flex-col @max-4xl:gap-3">
          {listing.entries.map((entry) => {
            const decision = DECISION[entry.decision];
            return (
              <tr
                key={`${entry.runId}:${entry.seq}`}
                className="@max-4xl:grid @max-4xl:grid-cols-[minmax(0,1fr)_auto] @max-4xl:gap-x-3 @max-4xl:gap-y-2 @max-4xl:rounded-lg @max-4xl:border @max-4xl:border-border @max-4xl:bg-surface @max-4xl:p-4 @max-4xl:shadow-xs"
              >
                <td
                  className={`text-xs whitespace-nowrap text-text-muted tabular ${NARROW_CELL} @max-4xl:col-start-2 @max-4xl:row-start-1 @max-4xl:self-center @max-4xl:text-right`}
                >
                  <time dateTime={entry.at.toISOString()}>{dateFormat.format(entry.at)}</time>
                </td>
                <td className={`${NARROW_CELL} @max-4xl:col-start-1 @max-4xl:row-start-1`}>
                  <span className={decision.className}>{decision.label}</span>
                </td>
                <td className={`min-w-0 ${NARROW_CELL} @max-4xl:col-span-2`}>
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
                <td className={`text-text-muted @4xl:min-w-56 ${NARROW_CELL} @max-4xl:col-span-2`}>
                  {policyLabel(entry.reason)}
                </td>
                <td className={`min-w-0 ${NARROW_CELL} @max-4xl:col-span-2`}>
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

function AuditBreadcrumb() {
  return (
    <>
      <Link href="/control" className="transition-colors hover:text-text">
        Mission Control
      </Link>{" "}
      <span aria-hidden="true">/</span> Audit log
    </>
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
    <PageShell width="wide">
      <PageHeader
        eyebrow={<AuditBreadcrumb />}
        title="Every policy decision, newest first"
        description="The policy engine evaluates each tool call before it runs. These are its decisions for your workspace, read from the append-only run event log, with the run each one belongs to."
      />

      {listing === null || total === 0 ? (
        <EmptyState
          title="No policy decisions yet"
          description="Each tool call a run makes in this workspace is checked by policy and its decision is listed here."
          action={
            <Link href={NEW_RUN_HREF} className="btn btn-secondary btn-sm">
              Start a run
            </Link>
          }
        />
      ) : (
        <div className="@container flex min-w-0 flex-col gap-4">
          <nav aria-label="Filter by decision" className="tablist w-fit">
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
            <EmptyState
              title={`No ${decision === undefined ? "" : `${DECISION[decision].label.toLowerCase()} `}decisions in this workspace`}
            />
          ) : (
            <Entries listing={listing} />
          )}
          {listing.entries.length === AUDIT_PAGE_SIZE ? (
            <p className="text-xs text-text-subtle">Showing the newest {AUDIT_PAGE_SIZE}.</p>
          ) : null}
        </div>
      )}
    </PageShell>
  );
}
