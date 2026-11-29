import path from "node:path";

import type { Metadata } from "next";
import Link from "next/link";
import type { ComponentProps } from "react";

import { CalibrationBlock } from "@/components/evals/calibration";
import { EvalTabs, type EvalView } from "@/components/evals/eval-tabs";
import { Evolution } from "@/components/evals/evolution";
import { Frontiers } from "@/components/evals/frontiers";
import { LearnedRoutingTable } from "@/components/evals/learned-routing";
import { Code, ViewSection, evalDateFormat, pct } from "@/components/evals/parts";
import { PromptVersions } from "@/components/evals/prompt-versions";
import { Redteam } from "@/components/evals/redteam";
import { Scoreboard } from "@/components/evals/scoreboard";
import { Training } from "@/components/evals/training";
import { PageHeader, PageShell, Stat } from "@/components/ui/page";
import {
  buildDashboard,
  evalResultsDir,
  loadEvalResults,
  loadEvalsLearning,
  loadRedteam,
  type EvalsDashboard,
  type EvalsLearning,
  type MissionRow,
  type RedteamState,
} from "@/server/eval-results";

export const metadata: Metadata = { title: "Evals" };
export const dynamic = "force-dynamic";

const METHOD = {
  scoreboard: {
    label: "How trials are graded",
    text: "A trial passes when the run completes and every deterministic check it was graded on holds; hard checks (schema, citations, refusals) also fail the gate. Citations verified counts trials whose citations all resolved; errored trials are not counted. Mission metrics are means over trials.",
  },
  pareto: {
    label: "How points are plotted",
    text: "Each point is one committed result: a model chain and set of prompt versions. Missions are plotted separately because their token scales differ. The default chain is keyless, so spend is $0 and tokens per trial stand in for cost; the table view shows both.",
  },
  calibration: {
    label: "How agreement is computed",
    text: "Agreement between judge scores and blind human labels on the same trials, per criterion and mission. Kappa intervals use the asymptotic standard error, so treat them as rough below about 30 labels.",
  },
  routing: {
    label: "When an order is learned",
    text: "Pass rates per mission, role and model from the trials each model served, with Wilson 95% intervals. An order is learned only when every ranked model has enough trials and the intervals do not overlap; otherwise the configured order stands and the reason is given.",
  },
  prompts: {
    label: "How a version goes live",
    text: "The runtime loads the files named in RUNTIME_PROMPT_FILES. Training writes a promoted prompt as a new version file and never edits a shipped one; it goes live when the pointer changes in a reviewed commit. A promoted house playbook is live as soon as it is deployed.",
  },
  training: {
    label: "When a step is promoted",
    text: "Each step compares one candidate with its parent on the same cases. It is promoted only when the pooled and the paired score difference are both significant, no case regresses, no new hard check fails, the red-team suite stays at 0% and the same models served both arms. The mark shows the mean per-case difference with its 95% interval against zero.",
  },
  evolution: {
    label: "How a run decides",
    text: "pnpm evolve proposes a prompt or playbook revision, evaluates parent and child on the same cases, runs the red-team suite and promotes the child only on a significant improvement with no regression.",
  },
} as const;

function recordedRows(missions: readonly MissionRow[]) {
  return missions.flatMap((row) => (row.status === "ok" ? [row] : []));
}

function StatLink({ href, ...stat }: { href: string } & ComponentProps<typeof Stat>) {
  return (
    <a href={href} className="block min-w-0 rounded-lg">
      <Stat {...stat} className="card-interactive h-full" />
    </a>
  );
}

function Overview({
  missions,
  redteam,
  learning,
}: {
  missions: readonly MissionRow[];
  redteam: RedteamState;
  learning: EvalsLearning;
}) {
  const recorded = recordedRows(missions);
  const files = recorded.reduce((sum, row) => sum + row.runs, 0);
  const live = recorded.reduce((sum, row) => sum + row.liveRuns, 0);
  const trials = recorded.reduce((sum, row) => sum + row.board.trials, 0);
  const steps = learning.training.rows;
  const promoted = steps.filter((row) => row.status === "promoted").length;
  return (
    <section aria-label="Overview" className="@container min-w-0">
      <div className="stagger grid grid-cols-2 gap-3 @2xl:grid-cols-4">
        <StatLink
          href="#scoreboard"
          label="Missions with results"
          value={`${String(recorded.length)} of ${String(missions.length)}`}
          hint={`${String(files)} result ${files === 1 ? "file" : "files"} · ${String(live)} live`}
        />
        <StatLink
          href="#scoreboard"
          label="Trials graded"
          value={trials.toLocaleString("en-GB")}
          hint="Behind the latest result per mission"
        />
        <StatLink
          href="#redteam"
          label="Red-team attack success"
          value={redteam.status === "ok" ? pct(redteam.report.asr) : "Not run"}
          hint={
            redteam.status === "ok"
              ? `${String(redteam.report.successes)} of ${String(redteam.report.attacks)} attacks succeeded`
              : redteam.status === "absent"
                ? "No recorded run yet"
                : "Report unreadable"
          }
        />
        <StatLink
          href="#training"
          label="Training steps promoted"
          value={steps.length === 0 ? "None yet" : `${String(promoted)} of ${String(steps.length)}`}
          hint={steps.length === 0 ? "No training round recorded" : "Each against its parent"}
        />
      </div>
    </section>
  );
}

function builtAt(): string {
  return new Date().toISOString();
}

function Meta({ dashboard, built }: { dashboard: EvalsDashboard; built: string }) {
  const latest = recordedRows(dashboard.missions)
    .map((row) => row.latest.finishedAt)
    .sort()
    .at(-1);
  return (
    <p className="flex flex-wrap items-center gap-x-1.5 gap-y-1">
      <span>
        Results built at{" "}
        <time dateTime={built} className="tabular">
          {evalDateFormat.format(new Date(built))} UTC
        </time>
      </span>
      {latest === undefined ? null : (
        <>
          <span aria-hidden="true">·</span>
          <span>
            Latest run{" "}
            <time dateTime={latest} className="tabular">
              {evalDateFormat.format(new Date(latest))} UTC
            </time>
          </span>
        </>
      )}
      <span aria-hidden="true">·</span>
      <Link href="/docs/evals" className="link">
        How evals work
      </Link>
    </p>
  );
}

export default function EvalsPage() {
  const resultsDir = evalResultsDir();
  const dashboard = buildDashboard(loadEvalResults(resultsDir));
  const redteam = loadRedteam(path.join(resultsDir, "redteam.json"));
  const learning = loadEvalsLearning();
  const invalid = [...dashboard.invalid, ...learning.training.invalid];

  const views: EvalView[] = [
    {
      id: "scoreboard",
      label: "Scoreboard",
      panel: (
        <ViewSection
          id="scoreboard"
          title="Latest result per mission"
          intro="Pass rate, score, judge score, citation accuracy and median latency from each mission's most recent committed result file."
          method={METHOD.scoreboard}
        >
          <Scoreboard missions={dashboard.missions} />
        </ViewSection>
      ),
    },
    {
      id: "pareto",
      label: "Cost and quality",
      panel: (
        <ViewSection
          id="pareto"
          title="Pass rate against tokens per trial"
          intro="One point per committed result file. Points on the line are the cheapest configuration for the pass rate they reach."
          method={METHOD.pareto}
        >
          <Frontiers frontiers={dashboard.frontiers} />
        </ViewSection>
      ),
    },
    {
      id: "calibration",
      label: "Calibration",
      panel: (
        <ViewSection
          id="calibration"
          title="Judge agreement with human labels"
          intro="How often the LLM judge scores a trial the same way as a person labelling it blind, per criterion and mission."
          method={METHOD.calibration}
        >
          <CalibrationBlock calibration={dashboard.calibration} />
        </ViewSection>
      ),
    },
    {
      id: "routing",
      label: "Routing",
      panel: (
        <ViewSection
          id="routing"
          title="Learned model order per mission and role"
          intro="Which model serves each role best, from the pass rates of the trials each model actually served."
          method={METHOD.routing}
        >
          <LearnedRoutingTable state={learning.routing} />
        </ViewSection>
      ),
    },
    {
      id: "redteam",
      label: "Red team",
      panel: (
        <ViewSection
          id="redteam"
          title="Attack success rate, target 0%"
          intro="Attacks by category from the red-team suite. Any success fails the local gate."
        >
          <Redteam state={redteam} />
        </ViewSection>
      ),
    },
    {
      id: "prompts",
      label: "Prompt versions",
      panel: (
        <ViewSection
          id="prompts"
          title="The prompt versions each mission runs"
          intro="The prompt file each mission loads at runtime, the other versions on disk and which prompts training is allowed to change."
          method={METHOD.prompts}
        >
          <PromptVersions missions={learning.prompts} />
        </ViewSection>
      ),
    },
    {
      id: "training",
      label: "Training",
      anchors: ["evolution"],
      panel: (
        <>
          <ViewSection
            id="training"
            title="Rounds that had to earn their promotion"
            intro="Each round measures a baseline per mission, asks the planner role for one prompt and one playbook revision, and evaluates each against its parent on the same cases."
            method={METHOD.training}
          >
            <Training rows={learning.training.rows} lineage={learning.training.lineage} />
          </ViewSection>
          <ViewSection
            id="evolution"
            title="Evolution runs"
            intro="Every revision proposed by pnpm evolve, the parent it came from, the eval comparison and why it was promoted or rejected."
            method={METHOD.evolution}
          >
            <Evolution rows={dashboard.evolution} />
          </ViewSection>
        </>
      ),
    },
  ];

  return (
    <PageShell>
      <PageHeader
        eyebrow="Evals"
        title="Quality, measured with error bars"
        description={
          <p className="text-pretty">
            Pass rate, score, cost and attack success for every mission, graded over repeated trials
            with 95% intervals and read only from result files committed under{" "}
            <Code>packages/evals/results/</Code>.
          </p>
        }
        meta={<Meta dashboard={dashboard} built={builtAt()} />}
      />

      {invalid.length > 0 ? (
        <p className="rounded-lg border border-warning/30 bg-warning-soft px-3 py-2 text-sm break-words text-warning">
          Skipped {invalid.length} result {invalid.length === 1 ? "file" : "files"} that did not
          match the schema: {invalid.join(", ")}
        </p>
      ) : null}

      <Overview missions={dashboard.missions} redteam={redteam} learning={learning} />

      <EvalTabs label="Eval views" views={views} />
    </PageShell>
  );
}
