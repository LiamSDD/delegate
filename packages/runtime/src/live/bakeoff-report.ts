import { PROBE_FAILURES, type ProbeFailure } from "../health/probe";
import { median, type TaskId } from "./bakeoff-tasks";

export interface BakeoffRow {
  provider: string;
  model: string;
  score: number;
  rounds: number;
  medianFirstTokenMs: number | null;
  failures: Record<ProbeFailure, number>;
}

export interface BakeoffAttempt {
  provider: string;
  model: string;
  task: TaskId;
  round: number;
  firstTokenMs: number | null;
  totalMs: number;
  passed: boolean;
  score: number;
  failure: ProbeFailure | null;
  note: string;
}

export interface BakeoffMeta {
  date: string;
  rounds: number;
  tasks: number;
  commit: string;
}

export function emptyFailures(): Record<ProbeFailure, number> {
  return Object.fromEntries(PROBE_FAILURES.map((failure) => [failure, 0])) as Record<
    ProbeFailure,
    number
  >;
}

export function summariseBakeoff(
  attempts: readonly BakeoffAttempt[],
  tasks: readonly TaskId[],
  rounds: number,
): BakeoffRow[] {
  const models = new Map<string, { provider: string; model: string; mine: BakeoffAttempt[] }>();
  for (const attempt of attempts) {
    const key = `${attempt.provider}/${attempt.model}`;
    const found = models.get(key);
    if (found === undefined)
      models.set(key, { provider: attempt.provider, model: attempt.model, mine: [attempt] });
    else found.mine.push(attempt);
  }
  return [...models.values()].map(({ provider, model, mine }) => {
    const taskScores = tasks.map((task) => {
      const runs = mine.filter((attempt) => attempt.task === task);
      return runs.length === 0 ? 0 : runs.reduce((sum, run) => sum + run.score, 0) / runs.length;
    });
    const failures = emptyFailures();
    for (const attempt of mine) if (attempt.failure !== null) failures[attempt.failure] += 1;
    return {
      provider,
      model,
      score:
        tasks.length === 0 ? 0 : taskScores.reduce((sum, score) => sum + score, 0) / tasks.length,
      rounds,
      medianFirstTokenMs: median(
        mine.flatMap((attempt) => (attempt.firstTokenMs === null ? [] : [attempt.firstTokenMs])),
      ),
      failures,
    };
  });
}

function seconds(ms: number | null): string {
  return ms === null ? "no answer" : `${(ms / 1000).toFixed(1)} s`;
}

function failureList(failures: Readonly<Record<ProbeFailure, number>>): string {
  const counted = [...PROBE_FAILURES]
    .sort()
    .filter((failure) => failures[failure] > 0)
    .map((failure) => `${failure} ${String(failures[failure])}`);
  return counted.length === 0 ? "none" : counted.join(", ");
}

function cell(text: string): string {
  return text.replace(/\|/g, "\\|").replace(/\s+/g, " ");
}

export function formatBakeoffReport(rows: readonly BakeoffRow[], meta: BakeoffMeta): string {
  const sorted = [...rows].sort(
    (a, b) =>
      b.score - a.score || a.provider.localeCompare(b.provider) || a.model.localeCompare(b.model),
  );
  const lines = [
    `# Free model bake-off, ${meta.date}`,
    "",
    `${String(meta.tasks)} tasks x ${String(meta.rounds)} rounds per model, commit ${meta.commit}`,
    "",
  ];
  if (sorted.length === 0) lines.push("No free model was reachable with the env this run had.");
  else {
    lines.push(
      "| Provider | Model | Score | Median first token | Failures |",
      "| --- | --- | --- | --- | --- |",
    );
    for (const row of sorted)
      lines.push(
        `| ${cell(row.provider)} | ${cell(row.model)} | ${row.score.toFixed(3)} | ${seconds(row.medianFirstTokenMs)} | ${failureList(row.failures)} |`,
      );
  }
  lines.push(
    "",
    "Score is the mean over tasks of each task's mean score across rounds (0 to 1).",
    "",
    "Measured on the owner's keys; scores are not a guarantee of availability.",
    "",
  );
  return lines.join("\n");
}
