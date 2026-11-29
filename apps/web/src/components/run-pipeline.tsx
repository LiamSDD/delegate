import Link from "next/link";

import { Section } from "@/components/ui/page";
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
    <Section
      id="how-it-works"
      title="How it works"
      description="What happens when you press Run, from the first plan to the finished deliverable."
      {...(stats === null
        ? {}
        : {
            actions: (
              <Link href="/evals" className="chip">
                <span className="font-medium text-success tabular">
                  {`${String(stats.attacksBlocked)}/${String(stats.attacks)}`}
                </span>
                <span className="min-w-0 truncate">attacks blocked · {stats.suite}</span>
              </Link>
            ),
          })}
    >
      <div className="@container">
        <ol className="grid grid-cols-1 gap-3 @2xl:grid-cols-5">
          {PIPELINE_STEPS.map((step, index) => (
            <li
              key={step.label}
              className="card flex min-w-0 items-start gap-3 p-4 @2xl:flex-col @2xl:gap-4"
            >
              <span
                aria-hidden="true"
                className="flex size-6 shrink-0 items-center justify-center rounded-full bg-ink text-2xs font-medium text-ink-fg tabular"
              >
                {index + 1}
              </span>
              <span className="flex min-w-0 flex-col gap-1">
                <span className="title-card">{step.label}</span>
                <span className="text-xs text-text-muted text-pretty">{step.detail}</span>
              </span>
            </li>
          ))}
        </ol>
      </div>
    </Section>
  );
}
