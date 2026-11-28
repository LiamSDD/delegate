import { mkdirSync, writeFileSync } from "node:fs";

import { expect, it } from "vitest";

import {
  QUIRK_DISABLE_THINKING,
  createOpenAICompatibleProvider,
} from "../providers/openai-compatible";
import {
  callModel,
  grade,
  median,
  requestFor,
  selectedTasks,
  type BakeoffJudge,
  type TaskId,
} from "./bakeoff-tasks";
import { loadRepoEnv } from "./env";

const BASE_URL = "https://integrate.api.nvidia.com/v1";
const ROUNDS = 2;

interface Candidate {
  model: string;
  quirks: string[];
  reasoningEffort?: "low";
  firstTokenMs: number;
  totalMs: number;
  parallelTasks?: boolean;
}

const FAST_TIMEOUTS = { firstTokenMs: 60_000, totalMs: 120_000 };

const CANDIDATES: Candidate[] = [
  {
    model: "nvidia/nemotron-3-ultra-550b-a55b",
    quirks: [QUIRK_DISABLE_THINKING],
    ...FAST_TIMEOUTS,
  },
  { model: "mistralai/mistral-large-4-1t-a52b", quirks: [], ...FAST_TIMEOUTS },
  { model: "minimaxai/minimax-m3.1-flash", quirks: [], ...FAST_TIMEOUTS },
  { model: "stepfun-ai/step-5-preview", quirks: [], ...FAST_TIMEOUTS },
  {
    model: "nvidia/nemotron-3.5-super-vl-120b-a12b",
    quirks: [QUIRK_DISABLE_THINKING],
    ...FAST_TIMEOUTS,
  },
  {
    model: "moonshotai/kimi-k3.1-pro",
    quirks: ["echo-reasoning-content"],
    reasoningEffort: "low",
    firstTokenMs: 300_000,
    totalMs: 600_000,
    parallelTasks: true,
  },
];

const JUDGES = [
  { model: "nvidia/nemotron-3-ultra-550b-a55b", quirks: [QUIRK_DISABLE_THINKING] },
  { model: "minimaxai/minimax-m3.1-flash", quirks: [] },
  { model: "mistralai/mistral-large-4-1t-a52b", quirks: [] },
];

const TASKS: TaskId[] = selectedTasks(process.env.BAKEOFF_TASKS);

interface Attempt {
  model: string;
  task: TaskId;
  round: number;
  firstTokenMs: number | null;
  totalMs: number;
  passed: boolean;
  score: number;
  note: string;
}

function nvidia(apiKey: string) {
  return createOpenAICompatibleProvider({ id: "nvidia", baseUrl: BASE_URL, apiKey });
}

function judgesFor(apiKey: string, candidate: Candidate): BakeoffJudge[] {
  return JUDGES.filter((entry) => entry.model !== candidate.model).map((judge) => ({
    name: judge.model.split("/")[1] ?? judge.model,
    call: (request) => callModel(nvidia(apiKey), judge, request, FAST_TIMEOUTS, [apiKey]),
  }));
}

async function runTask(
  apiKey: string,
  candidate: Candidate,
  task: TaskId,
  round: number,
): Promise<Attempt> {
  const outcome = await callModel(nvidia(apiKey), candidate, requestFor(task), candidate, [apiKey]);
  const graded = await grade(task, outcome, judgesFor(apiKey, candidate));
  return {
    model: candidate.model,
    task,
    round,
    firstTokenMs: outcome.firstTokenMs,
    totalMs: outcome.totalMs,
    passed: graded.passed,
    score: graded.score,
    note: graded.note,
  };
}

const DISABLE_THINKING = (process.env.BAKEOFF_DISABLE_THINKING ?? "").split(",");

async function runCandidate(apiKey: string, listed: Candidate): Promise<Attempt[]> {
  const candidate =
    DISABLE_THINKING.includes(listed.model) && !listed.quirks.includes(QUIRK_DISABLE_THINKING)
      ? { ...listed, quirks: [...listed.quirks, QUIRK_DISABLE_THINKING] }
      : listed;
  const attempts: Attempt[] = [];
  for (let round = 1; round <= ROUNDS; round += 1) {
    if (candidate.parallelTasks === true) {
      const batch = await Promise.all(TASKS.map((task) => runTask(apiKey, candidate, task, round)));
      attempts.push(...batch);
      if (batch.every((attempt) => attempt.firstTokenMs === null)) break;
    } else {
      for (const task of TASKS) attempts.push(await runTask(apiKey, candidate, task, round));
    }
  }
  return attempts;
}

it("bakes off NVIDIA catalog chat models on Delegate-shaped tasks", async () => {
  const env = loadRepoEnv();
  const apiKey = env.NVIDIA_API_KEY;
  expect(apiKey, "NVIDIA_API_KEY must be set in .env.local").toBeTruthy();
  if (apiKey === undefined) return;
  const results = (
    await Promise.all(
      CANDIDATES.filter(
        (candidate) =>
          process.env.BAKEOFF_MODELS === undefined ||
          process.env.BAKEOFF_MODELS.split(",").includes(candidate.model),
      ).map((candidate) => runCandidate(apiKey, candidate)),
    )
  ).flat();
  const summary = CANDIDATES.map((candidate) => {
    const mine = results.filter((attempt) => attempt.model === candidate.model);
    const byTask = Object.fromEntries(
      TASKS.map((task) => {
        const runs = mine.filter((attempt) => attempt.task === task);
        return [
          task,
          {
            pass: `${runs.filter((attempt) => attempt.passed).length}/${runs.length}`,
            score: runs.length === 0 ? 0 : runs.reduce((sum, a) => sum + a.score, 0) / runs.length,
          },
        ];
      }),
    );
    const quality = TASKS.reduce((sum, task) => sum + (byTask[task]?.score ?? 0), 0) / TASKS.length;
    const responded = mine.filter((attempt) => attempt.firstTokenMs !== null);
    return {
      model: candidate.model,
      quality: Number(quality.toFixed(3)),
      responded: `${responded.length}/${mine.length}`,
      medianFirstTokenMs: median(responded.map((attempt) => attempt.firstTokenMs ?? 0)),
      medianTotalMs: median(responded.map((attempt) => attempt.totalMs)),
      byTask,
    };
  }).sort((a, b) => b.quality - a.quality);
  const out = process.env.BAKEOFF_OUT;
  if (out !== undefined) {
    mkdirSync(out, { recursive: true });
    writeFileSync(
      `${out}/bakeoff.json`,
      JSON.stringify({ at: new Date().toISOString(), summary, results }, null, 2),
    );
  }
  console.warn(JSON.stringify(summary, null, 2));
  for (const attempt of results)
    console.warn(
      `${attempt.model} ${attempt.task}#${attempt.round} ttft=${attempt.firstTokenMs ?? "-"} total=${attempt.totalMs} ${attempt.passed ? "PASS" : "FAIL"} ${attempt.score.toFixed(2)} ${attempt.note}`,
    );
  expect(results.length).toBeGreaterThan(0);
}, 1_200_000);
