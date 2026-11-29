import { cookies } from "next/headers";

import { MissionCatalogue } from "@/components/mission-catalogue";
import { RunPipeline } from "@/components/run-pipeline";
import { type ExampleTarget, MissionInput } from "@/components/mission-input";
import { SectionHeading } from "@/components/section-heading";
import { TrustStrip } from "@/components/trust-strip";
import { isByokEnabled } from "@/flags";
import { AUTO_APPROVE_COOKIE } from "@/lib/runs/preferences";
import { pipelineStats } from "@/server/pipeline-stats";

const EXAMPLES: readonly ExampleTarget[] = [
  { label: "stripe.com", value: "https://stripe.com" },
  { label: "linear.app", value: "https://linear.app" },
  { label: "datadoghq.com", value: "https://www.datadoghq.com" },
  { label: "github.com/sindresorhus/ky", value: "https://github.com/sindresorhus/ky" },
  {
    label: "Map where our docs contradict the pricing page",
    value: "Map where our public docs contradict the pricing page",
  },
];

export default async function HomePage() {
  const autoApprove = (await cookies()).get(AUTO_APPROVE_COOKIE)?.value === "1";
  return (
    <div className="flex flex-col">
      <section
        aria-labelledby="hero-title"
        className="page flex flex-col items-center py-12 sm:py-16"
      >
        <div className="flex max-w-3xl flex-col items-center gap-4 text-center">
          <p className="eyebrow inline-flex items-center gap-2">
            <span aria-hidden="true" className="size-1.5 rounded-full bg-success" />
            <span>
              Live <span aria-hidden="true">·</span> Custom goals, X-ray, Automation Audit, Build it
            </span>
          </p>
          <h1
            id="hero-title"
            className="font-serif text-display-md tracking-display text-balance sm:text-display-lg"
          >
            Give it a goal.
            <br />
            Get back verified work.
          </h1>
          <p className="max-w-xl text-md text-text-muted text-pretty">
            Delegate turns a company&apos;s goals into finished, cited work, and checks every action
            against policy before it runs.
          </p>
        </div>
        <div className="mt-8 flex w-full max-w-3xl flex-col gap-12">
          <MissionInput
            examples={EXAMPLES}
            initialAutoApprove={autoApprove}
            models={isByokEnabled(process.env)}
          />
          <RunPipeline stats={pipelineStats()} />
        </div>
      </section>

      <section aria-labelledby="missions-title" className="border-t border-border">
        <div className="page flex flex-col gap-8 py-16">
          <SectionHeading label="Missions" title="What you can delegate" id="missions-title">
            Each mission is one folder: input schema, allowed tools, policies, deliverable schema
            and an eval dataset. Rows marked Live run today; the rest say when they arrive.
          </SectionHeading>
          <MissionCatalogue />
        </div>
      </section>

      <section aria-labelledby="trust-title" className="border-t border-border">
        <div className="page flex flex-col gap-8 py-16">
          <SectionHeading label="Trust" title="How it stays trustworthy" id="trust-title">
            Controls live in the runtime, not in prompts. Each claim links to the design it is built
            from.
          </SectionHeading>
          <TrustStrip />
        </div>
      </section>
    </div>
  );
}
