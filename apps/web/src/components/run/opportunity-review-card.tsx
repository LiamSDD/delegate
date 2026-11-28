"use client";

import { ArrowUpRight, Check, Hammer, Layers, RefreshCw } from "lucide-react";
import Link from "next/link";
import { useId } from "react";

import {
  BUILD_REVIEW_COPY,
  buildableKeys,
  buildOf,
  canBuild,
  opportunityKey,
  rowView,
  type RowBuild,
} from "@/lib/runs/build-review";

import { actionButton, Chip, Eyebrow, primaryButton } from "./primitives";
import { type BuildActions, type BuildRequestBody, useBuilds } from "./use-builds";

export interface ReviewItem {
  key: string;
  title: string;
  detail?: string;
  body: BuildRequestBody;
}

export function BuildCell({
  build,
  onBuild,
  label,
}: {
  build: RowBuild;
  onBuild?: () => void;
  label: string;
}) {
  const view = rowView(build);
  const buildable = canBuild(build);
  return (
    <div className="flex flex-col items-start gap-1 sm:items-end">
      {buildable && onBuild === undefined && view.href === null ? null : buildable ? (
        <div className="flex flex-wrap items-center gap-2">
          {onBuild === undefined ? null : (
            <button
              type="button"
              onClick={onBuild}
              aria-label={`${view.label}: ${label}`}
              className={actionButton}
            >
              <Hammer className="size-3.5" aria-hidden="true" />
              {view.label}
            </button>
          )}
          {view.href === null ? null : (
            <Link href={view.href} className={actionButton}>
              {BUILD_REVIEW_COPY.open}
              <ArrowUpRight className="size-3.5" aria-hidden="true" />
            </Link>
          )}
        </div>
      ) : view.href === null ? (
        <span
          role="status"
          className="inline-flex items-center gap-1.5 font-mono text-2xs text-text-muted"
        >
          {build.state === "starting" ? (
            <RefreshCw className="size-3 motion-safe:animate-spin" aria-hidden="true" />
          ) : null}
          {view.label}
        </span>
      ) : (
        <Link href={view.href} className={actionButton}>
          {build.state === "building" ? (
            <RefreshCw className="size-3.5 motion-safe:animate-spin" aria-hidden="true" />
          ) : null}
          {view.label}
          <ArrowUpRight className="size-3.5" aria-hidden="true" />
        </Link>
      )}
      {view.note === null ? null : (
        <Chip tone={view.tone} className="whitespace-normal">
          {view.note}
        </Chip>
      )}
    </div>
  );
}

export function BuildReview({
  items,
  actions,
  heading,
  intro,
}: {
  items: readonly ReviewItem[];
  actions: BuildActions;
  heading: string;
  intro: string;
}) {
  const headingId = useId();
  const { state, dispatch, build, buildAll } = actions;
  const keys = items.map((item) => item.key);
  const ready = buildableKeys(state, keys);
  const allApproved = keys.every((key) => state.approved[key] === true);
  return (
    <section
      aria-labelledby={headingId}
      className="flex flex-col gap-3 rounded-xl border border-border bg-surface p-4 shadow-sm print:hidden md:p-5"
    >
      <div className="flex flex-wrap items-start gap-3">
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <Eyebrow>Build</Eyebrow>
          <h3 id={headingId} className="text-md font-medium text-text">
            {heading}
          </h3>
          <p className="max-w-prose text-sm text-text-muted">{intro}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={ready.length === 0}
            onClick={() => {
              buildAll(keys);
            }}
            className={primaryButton}
          >
            <Layers className="size-3.5" aria-hidden="true" />
            {BUILD_REVIEW_COPY.buildAll(ready.length)}
          </button>
          <button
            type="button"
            disabled={allApproved}
            onClick={() => {
              dispatch({ type: "approve-all", keys });
            }}
            className={actionButton}
          >
            <Check className="size-3.5" aria-hidden="true" />
            {BUILD_REVIEW_COPY.approveAll}
          </button>
        </div>
      </div>
      {state.error === null ? null : (
        <p
          role="alert"
          className="rounded-md border border-danger/40 bg-danger-soft/40 px-3 py-2 text-xs text-danger"
        >
          {state.error}
        </p>
      )}
      <ol className="flex flex-col divide-y divide-border rounded-lg border border-border">
        {items.map((item, index) => {
          const approved = state.approved[item.key] === true;
          return (
            <li
              key={item.key}
              data-build-row={item.key}
              className="flex flex-col gap-2 px-3 py-2.5 sm:flex-row sm:items-center"
            >
              <div className="flex min-w-0 flex-1 items-start gap-3">
                <span className="mt-0.5 w-5 font-mono text-2xs text-text-subtle tabular">
                  {String(index + 1).padStart(2, "0")}
                </span>
                <div className="flex min-w-0 flex-col gap-1">
                  <span className="text-sm leading-5 text-pretty text-text">{item.title}</span>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {item.detail === undefined ? null : <Chip>{item.detail}</Chip>}
                    {approved ? (
                      <Chip tone="success">
                        <Check className="size-3" aria-hidden="true" />
                        {BUILD_REVIEW_COPY.approved}
                      </Chip>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          dispatch({ type: "approve", key: item.key });
                        }}
                        className="font-mono text-2xs text-text-muted underline decoration-border-strong underline-offset-4 hover:text-text"
                      >
                        {BUILD_REVIEW_COPY.approve}
                      </button>
                    )}
                  </div>
                </div>
              </div>
              <div className="pl-8 sm:pl-0">
                <BuildCell
                  build={buildOf(state, item.key)}
                  label={item.title}
                  onBuild={() => {
                    build(item.key, item.body);
                  }}
                />
              </div>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

export interface ReviewOpportunity {
  id: string;
  title: string;
  department?: string;
}

export function opportunityItems(
  runId: string,
  opportunities: readonly ReviewOpportunity[],
): ReviewItem[] {
  return opportunities.map((opportunity) => ({
    key: opportunityKey(runId, opportunity.id),
    title: opportunity.title,
    ...(opportunity.department === undefined ? {} : { detail: opportunity.department }),
    body: { kind: "opportunity", opportunityId: opportunity.id },
  }));
}

export function OpportunityReviewCard({
  runId,
  opportunities,
  buildsByKey = {},
}: {
  runId: string;
  opportunities: readonly ReviewOpportunity[];
  buildsByKey?: Readonly<Record<string, RowBuild>>;
}) {
  const actions = useBuilds(runId, buildsByKey);
  return (
    <BuildReview
      items={opportunityItems(runId, opportunities)}
      actions={actions}
      heading={BUILD_REVIEW_COPY.heading}
      intro={BUILD_REVIEW_COPY.intro}
    />
  );
}
