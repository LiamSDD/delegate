import Link from "next/link";

import type { PipelineStats } from "@/server/pipeline-stats";

export const PIPELINE_STEPS: readonly { label: string; detail: string }[] = [
  { label: "Plan", detail: "typed steps, checked in code" },
  { label: "You approve", detail: "or auto-approve" },
  { label: "Agents in parallel", detail: "web read in quarantine" },
  { label: "Every citation checked", detail: "unsupported claims removed" },
  { label: "Deliverable", detail: "cited, with next actions" },
];

export function RunPipeline({ stats }: { stats: PipelineStats | null }) {
  return (
    <section aria-label="What happens when you press Run" className="flex flex-col gap-4">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <p className="eyebrow">When you press Run</p>
        {stats === null ? null : (
          <Link
            href="/evals"
            className="text-xs text-text-subtle underline-offset-4 transition-colors hover:text-text hover:underline"
          >
            <span className="font-medium text-success tabular">
              {`${String(stats.attacksBlocked)}/${String(stats.attacks)}`}
            </span>{" "}
            attacks blocked · {stats.suite}
          </Link>
        )}
      </div>
      <ol className="grid grid-cols-1 gap-3 sm:grid-cols-5 sm:gap-4">
        {PIPELINE_STEPS.map((step, index) => (
          <li key={step.label} className="flex items-start gap-3 sm:flex-col sm:gap-2">
            <span className="flex h-5 shrink-0 items-center sm:w-full">
              <span
                aria-hidden="true"
                className="flex size-5 shrink-0 items-center justify-center rounded-full border border-border-strong bg-surface text-2xs font-medium text-text-muted tabular"
              >
                {index + 1}
              </span>
              {index < PIPELINE_STEPS.length - 1 ? (
                <span aria-hidden="true" className="ml-2 hidden h-px flex-1 bg-border sm:block" />
              ) : null}
            </span>
            <span className="flex min-w-0 flex-col gap-0.5">
              <span className="text-sm font-medium text-text">{step.label}</span>
              <span className="text-xs text-text-muted">{step.detail}</span>
            </span>
          </li>
        ))}
      </ol>
    </section>
  );
}
