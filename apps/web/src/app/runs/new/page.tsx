import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";

import { AutoStartRun } from "@/components/run/auto-start";
import { EmptyState, PageHeader, PageShell, Section } from "@/components/ui/page";
import { RunAgainButton } from "@/components/run/run-status";
import { missionLabel } from "@/lib/m2-contract";
import { draftFromQuery } from "@/lib/mission-draft";
import { runRequestFor } from "@/lib/run-request";
import { NEW_RUN_HREF } from "@/lib/runs/new-run";

export const metadata: Metadata = { title: "New run" };

function Row({ term, children }: { term: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-1 gap-1 px-4 py-3.5 @md:grid-cols-[9rem_minmax(0,1fr)] @md:items-baseline @md:gap-6">
      <dt className="text-sm text-text-muted">{term}</dt>
      <dd className="min-w-0 text-sm text-text">{children}</dd>
    </div>
  );
}

export default async function NewRunPage({ searchParams }: PageProps<"/runs/new">) {
  const { q } = await searchParams;
  const draft = draftFromQuery(q);

  if (draft === null) {
    return (
      <PageShell width="narrow">
        <PageHeader eyebrow="New run" title="Nothing to run yet" />
        <EmptyState
          title="Start from Studio"
          description="Paste a company URL, a GitHub repository or a goal into the box on the Studio page."
          action={
            <Link href={NEW_RUN_HREF} className="btn btn-primary">
              New run
            </Link>
          }
        />
      </PageShell>
    );
  }

  const { detected } = draft;
  const company = detected.kind === "company";
  const request = company
    ? null
    : runRequestFor(detected, {
        companyMission: "automation-audit",
        rawInput: draft.input,
      });

  return (
    <PageShell width="narrow">
      {company ? (
        <PageHeader
          eyebrow={
            <>
              New run <span aria-hidden="true">·</span> ready
            </>
          }
          title={`Analyse ${detected.target}`}
          description="Pick a mission: the AI Automation Audit ranks workflows to automate with an adjustable ROI model; the Company X-ray writes a cited brief."
          actions={
            <>
              <RunAgainButton
                input={{ missionId: "automation-audit", input: { url: detected.url } }}
                label="Start Automation Audit"
              />
              <RunAgainButton
                input={{ missionId: "company-xray", input: { url: detected.url } }}
                label="Start Company X-ray"
                secondary
              />
            </>
          }
        />
      ) : (
        <div className="flex flex-col gap-5">
          <PageHeader
            eyebrow={
              <>
                New run <span aria-hidden="true">·</span> starting
              </>
            }
            title={detected.kind === "repo" ? `X-ray ${detected.target}` : "Working on your goal"}
            description="The planner splits it into research, reading and verification steps; you see the plan before anything is fetched unless auto-approve is on."
          />
          {request === null ? null : (
            <div className="card-muted px-4 py-3">
              <AutoStartRun request={request} />
            </div>
          )}
        </div>
      )}

      <Section id="parsed" title="Parsed input">
        <div className="@container">
          <dl className="card flex flex-col divide-y divide-border">
            <Row term="Input">
              <span className="break-words">{draft.input}</span>
              {draft.truncated ? (
                <span className="ml-2 text-xs text-text-subtle">(truncated)</span>
              ) : null}
            </Row>
            <Row term="Detected">
              <span className="badge">{detected.label}</span>
            </Row>
            <Row term="Mission">
              {request === null
                ? "Automation Audit or Company X-ray"
                : missionLabel(request.missionId)}
            </Row>
          </dl>
        </div>
      </Section>

      <div className="flex flex-wrap items-center gap-2">
        <Link href={NEW_RUN_HREF} className="btn btn-secondary">
          Try another input
        </Link>
        <Link href="/runs" className="btn btn-ghost">
          Your runs
        </Link>
      </div>
    </PageShell>
  );
}
