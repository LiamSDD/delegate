import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";

import { AutoStartRun } from "@/components/run/auto-start";
import { RunAgainButton } from "@/components/run/run-status";
import { missionLabel } from "@/lib/m2-contract";
import { draftFromQuery } from "@/lib/mission-draft";
import { runRequestFor } from "@/lib/run-request";

export const metadata: Metadata = { title: "New run" };

function Row({ term, children }: { term: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-1 gap-1 px-4 py-3 sm:grid-cols-[9rem_minmax(0,1fr)] sm:items-baseline sm:gap-6">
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
      <div className="page flex flex-col gap-4 py-8 sm:py-10">
        <p className="eyebrow">New run</p>
        <h1 className="font-serif text-display-sm tracking-display">Nothing to run yet</h1>
        <p className="max-w-xl text-base text-text-muted">
          Start from the home page with a company URL, a GitHub repo or a goal.
        </p>
        <Link href="/?focus=mission" className="btn btn-primary w-fit">
          New run
        </Link>
      </div>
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
    <div className="page flex flex-col gap-8 py-8 sm:py-10">
      <header className="flex max-w-3xl flex-col gap-4">
        <p className="eyebrow">
          New run <span aria-hidden="true">·</span> {company ? "ready" : "starting"}
        </p>
        {company ? (
          <>
            <h1 className="font-serif text-display-sm tracking-display text-balance break-words">
              Analyse {detected.target}
            </h1>
            <p className="max-w-xl text-base text-pretty text-text-muted">
              Pick a mission: the AI Automation Audit ranks workflows to automate with an adjustable
              ROI model; the Company X-ray writes a cited brief.
            </p>
            <div className="flex flex-wrap gap-2">
              <RunAgainButton
                input={{ missionId: "automation-audit", input: { url: detected.url } }}
                label="Start Automation Audit"
              />
              <RunAgainButton
                input={{ missionId: "company-xray", input: { url: detected.url } }}
                label="Start Company X-ray"
              />
            </div>
          </>
        ) : (
          <>
            <h1 className="font-serif text-display-sm tracking-display text-balance break-words">
              {detected.kind === "repo" ? `X-ray ${detected.target}` : "Working on your goal"}
            </h1>
            <p className="max-w-xl text-base text-pretty text-text-muted">
              The planner splits it into research, reading and verification steps; you see the plan
              before anything is fetched unless auto-approve is on.
            </p>
            {request === null ? null : <AutoStartRun request={request} />}
          </>
        )}
      </header>

      <section aria-labelledby="parsed" className="flex max-w-3xl flex-col gap-3">
        <h2 id="parsed" className="text-sm font-medium text-text">
          Parsed input
        </h2>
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
      </section>

      <div className="flex flex-wrap items-center gap-2">
        <Link href="/?focus=mission" className="btn btn-secondary">
          Try another input
        </Link>
        <Link href="/runs" className="btn btn-ghost">
          Your runs
        </Link>
      </div>
    </div>
  );
}
