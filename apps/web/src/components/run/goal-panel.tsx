"use client";

import { Check, Copy, FileWarning } from "lucide-react";
import { useMemo, useState } from "react";

import { missionLabel, type GoalBriefDraft } from "@/lib/m2-contract";
import { type CitationTarget } from "@/lib/runs/brief";
import {
  goalBriefToMarkdown,
  goalCitationIndex,
  levelLabel,
  parseGoalBrief,
} from "@/lib/runs/goal";
import type { BriefArtifact } from "@/lib/runs/run-view";
import { cn } from "@/lib/utils";

import {
  CitationMarker,
  docBody,
  docCard,
  docHeader,
  docList,
  docSectionTitle,
  docTitle,
  SourceList,
} from "./brief-panel";
import {
  actionButton,
  Chip,
  errorCard,
  PanelHeading,
  PanelPlaceholder,
  type Tone,
} from "./primitives";
import { PartialNotice } from "./partial-notice";

function Cites({
  citations,
  index,
}: {
  citations: readonly string[];
  index: Map<string, CitationTarget>;
}) {
  return citations.map((sourceId) => {
    const target = index.get(sourceId);
    return target === undefined ? null : <CitationMarker key={sourceId} target={target} />;
  });
}

type GoalCoverage = NonNullable<NonNullable<GoalBriefDraft["verification"]>["goalCoverage"]>;

const COVERAGE_TEXT: Record<GoalCoverage["verdict"], { label: string; tone: Tone }> = {
  answered: { label: "goal answered", tone: "success" },
  partly: { label: "goal partly answered", tone: "warning" },
  not_answered: { label: "goal not answered", tone: "danger" },
};

function GoalCoverageLine({ coverage }: { coverage: GoalCoverage }) {
  const text = COVERAGE_TEXT[coverage.verdict];
  return (
    <div className="flex flex-col gap-1">
      <p className="flex flex-wrap items-center gap-1.5 text-xs text-text-subtle">
        <span>Goal coverage</span>
        <Chip tone={text.tone}>{text.label}</Chip>
        {coverage.researched === true ? <span>after a targeted research round</span> : null}
      </p>
      {coverage.verdict === "answered" ? null : (
        <p className="text-xs text-text-muted">
          {coverage.reason === "" ? null : `${coverage.reason} `}
          {coverage.missing.length === 0 ? null : `Missing: ${coverage.missing.join("; ")}.`}
        </p>
      )}
    </div>
  );
}

function Heading({ id, children }: { id: string; children: string }) {
  return (
    <h4 id={id} className={docSectionTitle}>
      {children}
    </h4>
  );
}

export function GoalBriefPanel({
  artifact,
  running,
}: {
  artifact: BriefArtifact | null;
  running: boolean;
}) {
  const parsed = useMemo(
    () =>
      artifact === null || artifact.content === null ? null : parseGoalBrief(artifact.content),
    [artifact],
  );
  const brief = parsed?.ok === true ? parsed.brief : null;
  const index = useMemo(
    () => (brief === null ? new Map<string, CitationTarget>() : goalCitationIndex(brief)),
    [brief],
  );
  const [copied, setCopied] = useState(false);

  return (
    <section aria-labelledby="goal-heading" className="flex flex-col gap-4">
      <PanelHeading
        id="goal-heading"
        title="Goal brief"
        meta={artifact === null ? undefined : `v${artifact.version}`}
        actions={
          brief === null ? undefined : (
            <button
              type="button"
              className={actionButton}
              onClick={() => {
                void navigator.clipboard.writeText(goalBriefToMarkdown(brief)).then(() => {
                  setCopied(true);
                  setTimeout(() => {
                    setCopied(false);
                  }, 2000);
                });
              }}
            >
              {copied ? (
                <Check className="size-3.5" aria-hidden="true" />
              ) : (
                <Copy className="size-3.5" aria-hidden="true" />
              )}
              {copied ? "Copied" : "Copy Markdown"}
            </button>
          )
        }
      />

      {artifact === null || artifact.content === null ? (
        <PanelPlaceholder
          waiting={running}
          waitingText="The goal brief renders here once the editor has drafted it from the research."
          emptyText="This run produced no goal brief."
        >
          <span className="skeleton h-6 w-3/4" />
          <span className="skeleton h-3 w-11/12" />
          <span className="skeleton h-3 w-4/5" />
          <span className="skeleton mt-2 h-16 rounded-lg" />
        </PanelPlaceholder>
      ) : parsed?.ok === false ? (
        <div role="alert" className={errorCard}>
          <p className="flex items-center gap-2 text-sm font-medium text-danger">
            <FileWarning className="size-4" aria-hidden="true" />
            Unexpected artifact shape
          </p>
          <p className="text-sm text-text-muted">
            Version {artifact.contentVersion ?? artifact.version} does not match the goal brief
            schema, so it is not rendered. Nothing was guessed.
          </p>
          <ul className="font-mono text-2xs break-words text-text-muted">
            {parsed.issues.map((issue) => (
              <li key={issue}>{issue}</li>
            ))}
          </ul>
        </div>
      ) : brief === null ? null : (
        <article className={docCard}>
          <header className={docHeader}>
            <PartialNotice partial={brief.partial} />
            <h3 className={docTitle}>{brief.objective}</h3>
            <p className="text-sm text-text-muted">
              {brief.company === null ? (
                "No company named; research covered the topic."
              ) : (
                <>
                  {brief.company.name}{" "}
                  <a
                    href={brief.company.url}
                    target="_blank"
                    rel="noopener noreferrer nofollow"
                    className="link"
                  >
                    {new URL(brief.company.url).hostname.replace(/^www\./, "")}
                  </a>{" "}
                  <span className="text-xs text-text-subtle">
                    {brief.company.resolvedBy === "wikidata"
                      ? `resolved via Wikidata ${brief.company.entity ?? ""}`
                      : brief.company.resolvedBy === "input"
                        ? "given"
                        : "named in the goal"}
                  </span>
                </>
              )}
            </p>
            {brief.status === "draft" ? (
              <Chip tone="neutral" className="w-fit">
                draft · critic pending
              </Chip>
            ) : null}
            {brief.verification === undefined ? null : (
              <p className="text-xs text-text-subtle tabular">
                {brief.verification.citationAccuracy === null
                  ? "citations unchecked"
                  : `citations ${String(Math.round(brief.verification.citationAccuracy * 100))}% supported`}
                {brief.verification.specificity.score === null
                  ? ""
                  : ` · specificity ${String(Math.round(brief.verification.specificity.score * 100))}%`}
                {brief.verification.specificity.generic === 0
                  ? ""
                  : ` (${String(brief.verification.specificity.generic)} generic claims moved or dropped)`}
                {brief.verification.research === undefined
                  ? ""
                  : ` · ${String(brief.verification.research.rounds.length)} research round${brief.verification.research.rounds.length === 1 ? "" : "s"}`}
              </p>
            )}
            {brief.verification?.goalCoverage === undefined ? null : (
              <GoalCoverageLine coverage={brief.verification.goalCoverage} />
            )}
          </header>

          <div className={cn(docBody, "stagger")}>
            {brief.context === undefined || brief.context.length === 0 ? null : (
              <aside
                aria-label="Context"
                className="card-muted flex max-w-prose flex-col gap-1.5 px-4 py-3 text-sm leading-6 text-text-muted"
              >
                <span className="eyebrow">Context</span>
                {brief.context.map((line, c) => (
                  <p key={String(c)}>
                    {line.text}
                    <Cites citations={line.citations} index={index} />
                  </p>
                ))}
              </aside>
            )}

            {brief.workstreams.length === 0 ? (
              <p className="card-muted max-w-prose px-4 py-3 text-sm text-text-muted">
                No finding survived citation checks, so there are no workstreams. Nothing was
                guessed.
              </p>
            ) : (
              brief.workstreams.map((stream, s) => (
                <section
                  key={stream.name}
                  aria-labelledby={`stream-${String(s)}`}
                  className="flex max-w-prose flex-col gap-2"
                >
                  <Heading id={`stream-${String(s)}`}>{stream.name}</Heading>
                  <ul className={docList}>
                    {stream.findings.map((finding, f) => (
                      <li key={`${String(s)}-${String(f)}`}>
                        {finding.text}
                        <Cites citations={finding.citations} index={index} />
                        {finding.support === undefined ? null : (
                          <Chip tone="warning" className="ml-2 align-middle">
                            {finding.support}
                          </Chip>
                        )}
                      </li>
                    ))}
                  </ul>
                </section>
              ))
            )}

            <section aria-labelledby="goal-actions" className="flex flex-col gap-3">
              <div className="flex flex-col gap-0.5">
                <Heading id="goal-actions">Action plan</Heading>
                <p className="text-xs text-text-subtle">{brief.rankFormula}</p>
              </div>
              {brief.actions.length === 0 ? (
                <p className="text-sm text-text-subtle">No cited action could be proposed.</p>
              ) : (
                <ol className="stagger flex flex-col gap-2">
                  {brief.actions.map((action) => (
                    <li
                      key={action.rank}
                      className="flex gap-3 rounded-lg border border-border bg-surface px-3 py-3 @xl:px-4"
                    >
                      <span className="flex size-6 shrink-0 items-center justify-center rounded-md bg-ink text-2xs font-medium text-ink-fg tabular">
                        {action.rank}
                      </span>
                      <div className="flex min-w-0 flex-col gap-1.5">
                        <p className="title-card leading-6">{action.title}</p>
                        <p className="text-sm leading-6 text-text-muted">
                          {action.basis.text}
                          <Cites citations={action.basis.citations} index={index} />
                        </p>
                        {action.firstStep === undefined ? null : (
                          <p className="text-sm leading-6 text-text">
                            <span className="text-text-subtle">First step: </span>
                            {action.firstStep}
                          </p>
                        )}
                        {action.successMetric === undefined ? null : (
                          <p className="text-sm leading-6 text-text">
                            <span className="text-text-subtle">Success: </span>
                            {action.successMetric}
                          </p>
                        )}
                        <div className="flex flex-wrap gap-1.5 pt-0.5">
                          <Chip>{action.owner}</Chip>
                          <Chip>effort {levelLabel(action.effort).toLowerCase()}</Chip>
                          <Chip tone={action.impact === "high" ? "success" : "neutral"}>
                            impact {levelLabel(action.impact).toLowerCase()}
                          </Chip>
                          <Chip>score {action.score}</Chip>
                          {action.mission === null ? null : (
                            <Chip tone="accent">{missionLabel(action.mission)}</Chip>
                          )}
                        </div>
                      </div>
                    </li>
                  ))}
                </ol>
              )}
            </section>

            {brief.risks.length === 0 ? null : (
              <section aria-labelledby="goal-risks" className="flex max-w-prose flex-col gap-2">
                <Heading id="goal-risks">Risks</Heading>
                <ul className={cn(docList, "marker:text-warning")}>
                  {brief.risks.map((risk, r) => (
                    <li key={String(r)}>
                      {risk.text}
                      <Cites citations={risk.citations} index={index} />
                    </li>
                  ))}
                </ul>
              </section>
            )}

            {brief.openQuestions.length === 0 ? null : (
              <section aria-labelledby="goal-questions" className="flex max-w-prose flex-col gap-2">
                <Heading id="goal-questions">Open questions</Heading>
                <ul className={cn(docList, "text-text-muted")}>
                  {brief.openQuestions.map((question) => (
                    <li key={question}>{question}</li>
                  ))}
                </ul>
              </section>
            )}
          </div>

          <SourceList
            id="goal-sources"
            empty="No cited sources."
            sources={brief.sources.map((source) => ({
              sourceId: source.sourceId,
              url: source.url,
              title: source.title,
              detail: `${source.kind.replace("_", " ")} · fetched ${new Date(source.fetchedAt).toLocaleString()}`,
              number: index.get(source.sourceId)?.number,
            }))}
          />
        </article>
      )}
    </section>
  );
}
