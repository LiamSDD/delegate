import { ArrowRight } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";

import type { EvolutionLog } from "@delegate/evals/evolution";

import { EmptyState, PageHeader, PageShell, Section } from "@/components/ui/page";
import { missionLabel } from "@/lib/m2-contract";
import { currentGuest } from "@/server/page-session";
import {
  evolutionDir,
  listPlaybookCards,
  loadEvolutionLogs,
  type PlaybookCard,
} from "@/server/playbooks";
import { NEW_RUN_HREF } from "@/lib/runs/new-run";

export const metadata: Metadata = { title: "Playbooks" };

const dateFormat = new Intl.DateTimeFormat("en-GB", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "UTC",
});

function keyLabel(key: string): string {
  const [mission = key, category] = key.split(":");
  return category === undefined ? missionLabel(mission) : `${missionLabel(mission)} · ${category}`;
}

function pct(value: number): string {
  return `${Math.round(value * 100)}%`;
}

function armLabel(arm: EvolutionLog["decision"]["baseline"]): string {
  if (arm.mean === null) return "no trials";
  const ci =
    arm.lower === null || arm.upper === null ? "" : ` [${pct(arm.lower)}–${pct(arm.upper)}]`;
  return `${pct(arm.mean)}${ci} · n=${arm.n}`;
}

function PlaybookSection({ playbook }: { playbook: PlaybookCard }) {
  return (
    <li className="card @container flex min-w-0 flex-col gap-4 p-5">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="title-card">{keyLabel(playbook.key)}</h3>
        <span className={playbook.scope === "house" ? "badge badge-accent" : "badge"}>
          {playbook.scope === "house" ? "house" : "this workspace"}
        </span>
        <span className="text-xs text-text-subtle tabular @xl:ml-auto">
          v{playbook.version} · {playbook.runs} run{playbook.runs === 1 ? "" : "s"}
          {playbook.origin === "shipped" ? " · shipped file" : ""} · updated{" "}
          <time dateTime={playbook.updatedAt}>
            {dateFormat.format(new Date(playbook.updatedAt))}
          </time>{" "}
          UTC
        </span>
      </div>
      {playbook.entries.length === 0 ? (
        <p className="text-sm text-text-muted">No entries kept yet.</p>
      ) : (
        <ul className="flex min-w-0 flex-col divide-y divide-border rounded-lg border border-border">
          {playbook.entries.map((entry) => (
            <li
              key={entry.id}
              className="flex min-w-0 flex-col gap-1.5 px-3 py-2.5 @xl:flex-row @xl:items-start @xl:gap-3"
            >
              <span className="flex shrink-0 items-center gap-1.5">
                <span
                  className={
                    entry.polarity === "keep" ? "badge badge-success" : "badge badge-warning"
                  }
                >
                  {entry.polarity}
                </span>
                <span className="text-xs text-text-subtle">{entry.kind}</span>
              </span>
              <span className="min-w-0 text-sm break-words text-text">{entry.text}</span>
              <span className="shrink-0 text-xs text-text-subtle tabular @xl:ml-auto">
                {entry.polarity === "keep"
                  ? `${entry.score.toFixed(2)} [${entry.lower.toFixed(2)}–${entry.upper.toFixed(2)}] · `
                  : ""}
                {entry.evidence} run{entry.evidence === 1 ? "" : "s"}
              </span>
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}

function EvolutionRow({ log }: { log: EvolutionLog }) {
  const promoted = log.decision.status === "promoted";
  const parent =
    log.kind === "prompt"
      ? `${log.parent.prompt.name}@${log.parent.prompt.version}`
      : `house v${log.parent.playbook.version}`;
  const child =
    log.kind === "prompt"
      ? `${log.child.prompt.name}@${log.child.prompt.version}`
      : `house v${log.child.playbook.version}`;
  return (
    <li className="@container flex min-w-0 flex-col gap-2 p-4">
      <div className="flex flex-wrap items-center gap-2">
        <span className={promoted ? "badge badge-success" : "badge"}>{log.decision.status}</span>
        <code className="flex min-w-0 flex-wrap items-center gap-1 text-xs break-all text-text">
          <span>{parent}</span>
          <ArrowRight className="size-3 shrink-0 text-text-subtle" role="img" aria-label="to" />
          <span>{child}</span>
        </code>
        <span className="text-xs text-text-subtle">
          {log.kind} ·{" "}
          <time dateTime={log.startedAt}>{dateFormat.format(new Date(log.startedAt))}</time> UTC
        </span>
      </div>
      <dl className="grid grid-cols-1 gap-x-6 gap-y-1 text-xs @xl:grid-cols-3">
        <div className="flex gap-1.5">
          <dt className="text-text-subtle">baseline</dt>
          <dd className="text-text tabular">{armLabel(log.decision.baseline)}</dd>
        </div>
        <div className="flex gap-1.5">
          <dt className="text-text-subtle">candidate</dt>
          <dd className="text-text tabular">{armLabel(log.decision.candidate)}</dd>
        </div>
        <div className="flex gap-1.5">
          <dt className="text-text-subtle">red-team</dt>
          <dd className="text-text tabular">
            {log.redteam.successes}/{log.redteam.attacks} succeeded
          </dd>
        </div>
      </dl>
      <p className="text-xs text-pretty text-text-muted">{log.decision.reasons[0]}</p>
    </li>
  );
}

export default async function PlaybooksPage() {
  const guest = await currentGuest();
  const playbooks = guest === null ? [] : await listPlaybookCards(guest.app, guest.session);
  const evolution = loadEvolutionLogs(evolutionDir());

  return (
    <PageShell>
      <PageHeader
        eyebrow={
          <span>
            <Link href="/agents" className="transition-colors hover:text-text">
              Agents
            </Link>{" "}
            / Playbooks
          </span>
        }
        title="What the agents learned"
        description="After every run, code turns the event log into a few typed lessons: which plans finished, which sources were cited, what the critic removed and which steps failed or were slow. Scores are Beta posterior means of run success with 95% intervals. The planner reads at most six entries per run, and the run log records which."
      />

      <Section id="playbooks-heading" title="Current playbooks">
        {playbooks.length === 0 ? (
          <EmptyState
            title="No playbooks yet"
            description="Lessons appear here after a run in this workspace finishes; the next run of the same mission starts with them."
            action={
              <Link href={NEW_RUN_HREF} className="btn btn-secondary btn-sm">
                Start a mission
              </Link>
            }
          />
        ) : (
          <ul className="stagger flex min-w-0 flex-col gap-3">
            {playbooks.map((playbook) => (
              <PlaybookSection key={`${playbook.scope}-${playbook.key}`} playbook={playbook} />
            ))}
          </ul>
        )}
      </Section>

      <Section
        id="evolution-heading"
        title="Evolution timeline"
        description={
          <p className="text-pretty">
            <code className="rounded-xs bg-surface-2 px-1 py-0.5 text-xs text-text">
              pnpm evolve --mission xray
            </code>{" "}
            proposes a planner prompt or house playbook revision and runs the eval set on both. A
            candidate is promoted only with a statistically supported win, no case regression, no
            extra hard-check failure and a red-team attack success rate of 0%.
          </p>
        }
      >
        {evolution.logs.length === 0 ? (
          <EmptyState
            title="No evolution has been run yet"
            description="Every prompt is still its hand-written version."
          />
        ) : (
          <ol className="card stagger flex min-w-0 flex-col divide-y divide-border overflow-hidden">
            {evolution.logs.map((log) => (
              <EvolutionRow key={log.id} log={log} />
            ))}
          </ol>
        )}
        {evolution.invalid.length === 0 ? null : (
          <p className="rounded-lg border border-warning/30 bg-warning-soft px-3 py-2 text-sm break-words text-warning">
            {evolution.invalid.length} evolution log
            {evolution.invalid.length === 1 ? "" : "s"} failed validation:{" "}
            {evolution.invalid.join(", ")}
          </p>
        )}
      </Section>
    </PageShell>
  );
}
