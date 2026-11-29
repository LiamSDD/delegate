import { cookies } from "next/headers";

import { MissionCatalogue } from "@/components/mission-catalogue";
import { RunPipeline } from "@/components/run-pipeline";
import { type ExampleTarget, MissionInput } from "@/components/mission-input";
import { TrustStrip } from "@/components/trust-strip";
import { PageShell, Section } from "@/components/ui/page";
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
      <section aria-labelledby="hero-title" className="hero-backdrop z-10">
        <div className="page flex flex-col items-center gap-8 pt-[clamp(3rem,1.75rem+5vw,6.5rem)] pb-[clamp(1rem,0.5rem+2vw,2rem)] sm:gap-10">
          <div className="flex max-w-3xl min-w-0 flex-col items-center gap-5 text-center">
            <p className="inline-flex max-w-full min-w-0 items-center gap-2 rounded-full border border-border bg-surface py-1 pr-3 pl-1 text-xs text-text-muted shadow-xs">
              <span className="badge badge-success">
                <span aria-hidden="true" className="size-1.5 rounded-full bg-success" />
                Live
              </span>
              <span className="sr-only">·</span>
              <span className="min-w-0 truncate">
                Custom goals, X-ray, Automation Audit, Build it
              </span>
            </p>
            <h1 id="hero-title" className="title-hero">
              Give it a goal.
              <br />
              Get back verified work.
            </h1>
            <p className="lead max-w-xl">
              Delegate turns a company&apos;s goals into finished, cited work, and checks every
              action against policy before it runs.
            </p>
          </div>
          <div className="w-full max-w-3xl min-w-0">
            <MissionInput
              examples={EXAMPLES}
              initialAutoApprove={autoApprove}
              models={isByokEnabled(process.env)}
            />
          </div>
        </div>
      </section>

      <PageShell className="gap-[clamp(3rem,2rem+3vw,5rem)]">
        <RunPipeline stats={pipelineStats()} />
        <Section
          id="missions-title"
          title="What you can delegate"
          description="Each mission is one folder: input schema, allowed tools, policies, deliverable schema and an eval dataset. Cards marked Live run today; the rest say when they arrive."
        >
          <MissionCatalogue />
        </Section>
        <Section
          id="trust-title"
          title="How it stays trustworthy"
          description="Controls live in the runtime, not in prompts. Each claim links to the design it is built from."
        >
          <TrustStrip />
        </Section>
      </PageShell>
    </div>
  );
}
