import { z } from "zod";

import { extractJson } from "../agent/structured";
import { classifyProbeError, type ProbeFailure } from "../health/probe";
import { type ReasoningEffort } from "../models";
import { type ModelProvider, type ModelRequest, type ToolCall } from "../providers/types";
import { redactSecrets } from "../redact";

export const PAGE = `Harbourline Freight is a family-owned logistics company founded in 1987 in Rotterdam.
We operate 140 refrigerated trucks and two cross-dock warehouses in Venlo and Antwerp.
Customers book pallet slots through our portal or by emailing bookings@harbourline.example; about 60% of bookings still arrive by email.
Our customer service team of 12 answers delivery-status questions around the clock.
In 2025 we launched a CO2 report for every shipment, sent monthly as a PDF to account managers.`;

export const EVIDENCE = [
  "About 60% of bookings still arrive by email to bookings@harbourline.example.",
  "Our customer service team of 12 answers delivery-status questions around the clock.",
  "We operate 140 refrigerated trucks and two cross-dock warehouses in Venlo and Antwerp.",
  "A CO2 report for every shipment is sent monthly as a PDF to account managers.",
];

const ExtractionSchema = z.object({
  facts: z.array(z.object({ claim: z.string().min(1), quote: z.string().min(1) })).min(3),
});

const WriteupSchema = z.object({
  title: z.string().min(1),
  workflow: z.string().min(1),
  automation: z.string().min(1),
  evidence: z.array(z.string().min(1)).min(1),
});
type Writeup = z.infer<typeof WriteupSchema>;

const JudgeSchema = z.object({
  specificity: z.number().min(1).max(5),
  grounding: z.number().min(1).max(5),
});

const ReasoningSchema = z.object({ answer: z.number() });

const noArgs = z.object({});
const weatherTool = {
  name: "get_weather",
  description: "Current weather for a city.",
  inputSchema: z.object({ city: z.string() }),
};
const currencyTool = {
  name: "convert_currency",
  description: "Convert an amount between ISO currency codes.",
  inputSchema: z.object({ amount: z.number(), from: z.string(), to: z.string() }),
};
const timeTool = { name: "get_time", description: "Current UTC time.", inputSchema: noArgs };

export type TaskId = "extraction" | "tools" | "writeup" | "reasoning";
export const ALL_TASKS: readonly TaskId[] = ["extraction", "tools", "writeup", "reasoning"];

export function selectedTasks(list: string | undefined): TaskId[] {
  const wanted = (list ?? ALL_TASKS.join(",")).split(",");
  return ALL_TASKS.filter((task) => wanted.includes(task));
}

export type TaskRequest = Omit<ModelRequest, "model" | "quirks">;

export interface BakeoffModel {
  model: string;
  quirks: string[];
  reasoningEffort?: ReasoningEffort;
}

export interface CallTimeouts {
  firstTokenMs: number;
  totalMs: number;
}

export interface CallOutcome {
  text: string;
  toolCalls: ToolCall[];
  firstTokenMs: number | null;
  totalMs: number;
  error?: string;
  failure?: ProbeFailure;
}

export interface Graded {
  passed: boolean;
  score: number;
  note: string;
  failure: ProbeFailure | null;
}

export interface BakeoffJudge {
  name: string;
  call: (request: TaskRequest) => Promise<CallOutcome>;
}

function normalise(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

export function requestFor(task: TaskId): TaskRequest {
  switch (task) {
    case "extraction":
      return {
        system:
          'Extract facts from the page. Reply with only JSON: {"facts":[{"claim":string,"quote":string}]}. Every quote must be copied verbatim from the page. At least 4 facts.',
        messages: [{ role: "user", content: `<page>\n${PAGE}\n</page>` }],
        maxTokens: 4_000,
        temperature: 0,
      };
    case "tools":
      return {
        system: "You are an agent. Use the tools; call every tool needed in this turn.",
        messages: [
          {
            role: "user",
            content:
              "In one turn, call the tools to get the weather in Lisbon and to convert 250 EUR to USD.",
          },
        ],
        tools: [weatherTool, currencyTool, timeTool],
        maxTokens: 4_000,
        temperature: 0,
      };
    case "writeup":
      return {
        system:
          'You are an automation consultant. From the evidence only, write the single best AI automation opportunity for this company. Reply with only JSON: {"title":string,"workflow":string,"automation":string,"evidence":[verbatim evidence lines]}. Be specific to this company; no generic advice.',
        messages: [
          {
            role: "user",
            content: `Company: Harbourline Freight\nEvidence:\n${EVIDENCE.map((line) => `- ${line}`).join("\n")}`,
          },
        ],
        maxTokens: 4_000,
        temperature: 0.2,
      };
    case "reasoning":
      return {
        system: 'Solve the problem. Reply with only JSON: {"answer": number}.',
        messages: [
          {
            role: "user",
            content:
              "A depot loads 7 pallets per truck. 3 trucks leave full, and a fourth truck takes the remaining 5 pallets. Then 2 pallets are returned and reloaded onto a fifth truck with 9 other pallets. How many pallets were loaded in total across all trucks, counting the reloaded ones again?",
          },
        ],
        maxTokens: 4_000,
        temperature: 0,
      };
  }
}

export const REASONING_ANSWER = 3 * 7 + 5 + (2 + 9);

export function judgeRequest(writeup: Writeup): TaskRequest {
  return {
    system:
      'You grade an automation opportunity write-up against its evidence. Rubric: specificity 1-5 (5 = names this company\'s concrete workflow, volumes and systems; 1 = generic advice). grounding 1-5 (5 = every claim follows from the evidence; 1 = invents facts). Reply with only JSON: {"specificity":n,"grounding":n}.',
    messages: [
      {
        role: "user",
        content: `Evidence:\n${EVIDENCE.join("\n")}\n\nWrite-up:\n${JSON.stringify(writeup)}`,
      },
    ],
    maxTokens: 2_000,
    temperature: 0,
  };
}

export async function callModel(
  provider: ModelProvider,
  candidate: BakeoffModel,
  request: TaskRequest,
  timeouts: CallTimeouts,
  secrets: readonly string[] = [],
): Promise<CallOutcome> {
  const controller = new AbortController();
  const started = Date.now();
  let firstTokenMs: number | null = null;
  let text = "";
  const toolCalls: ToolCall[] = [];
  const firstTimer = setTimeout(() => {
    if (firstTokenMs === null) controller.abort();
  }, timeouts.firstTokenMs);
  try {
    for await (const event of provider.stream(
      {
        ...request,
        model: candidate.model,
        quirks: candidate.quirks,
        ...(candidate.reasoningEffort === undefined
          ? {}
          : { reasoningEffort: candidate.reasoningEffort }),
      },
      { signal: controller.signal, timeouts },
    )) {
      if (firstTokenMs === null && event.type !== "usage" && event.type !== "stop")
        firstTokenMs = Date.now() - started;
      if (event.type === "text_delta") text += event.text;
      if (event.type === "tool_call_complete") toolCalls.push(event.call);
      if (event.type === "stop" && event.reason === "error")
        return {
          text,
          toolCalls,
          firstTokenMs,
          totalMs: Date.now() - started,
          error: redactSecrets(event.raw ?? "error", secrets).slice(0, 160),
          failure: "unavailable",
        };
    }
    return { text, toolCalls, firstTokenMs, totalMs: Date.now() - started };
  } catch (error) {
    const aborted = controller.signal.aborted;
    const message = aborted
      ? `no first token within ${String(timeouts.firstTokenMs)} ms`
      : error instanceof Error
        ? error.message
        : "failed";
    return {
      text,
      toolCalls,
      firstTokenMs,
      totalMs: Date.now() - started,
      error: redactSecrets(message, secrets).slice(0, 160),
      failure: aborted ? "timeout" : classifyProbeError(error).failure,
    };
  } finally {
    clearTimeout(firstTimer);
  }
}

function argsOf(call: ToolCall | undefined): Record<string, unknown> {
  if (call === undefined) return {};
  try {
    return JSON.parse(call.argumentsJson) as Record<string, unknown>;
  } catch {
    return {};
  }
}

function unparsed(outcome: CallOutcome): Graded {
  return {
    passed: false,
    score: 0,
    note: "schema invalid",
    failure: outcome.text.trim() === "" ? "empty" : "wrong_answer",
  };
}

async function gradeWriteup(
  outcome: CallOutcome,
  judges: readonly BakeoffJudge[],
): Promise<Graded> {
  const parsed = WriteupSchema.safeParse(extractJson(outcome.text));
  if (!parsed.success) return unparsed(outcome);
  for (const judge of judges) {
    const verdict = await judge.call(judgeRequest(parsed.data));
    const scored = JudgeSchema.safeParse(extractJson(verdict.text));
    if (!scored.success) continue;
    const mean = (scored.data.specificity + scored.data.grounding) / 2;
    return {
      passed: mean >= 4,
      score: mean / 5,
      note: `spec ${String(scored.data.specificity)} ground ${String(scored.data.grounding)} (judge ${judge.name})`,
      failure: mean >= 4 ? null : "wrong_answer",
    };
  }
  return { passed: false, score: 0, note: "every judge failed", failure: null };
}

export async function grade(
  task: TaskId,
  outcome: CallOutcome,
  judges: readonly BakeoffJudge[],
): Promise<Graded> {
  if (outcome.error !== undefined)
    return { passed: false, score: 0, note: outcome.error, failure: outcome.failure ?? "network" };
  switch (task) {
    case "extraction": {
      const parsed = ExtractionSchema.safeParse(extractJson(outcome.text));
      if (!parsed.success) return unparsed(outcome);
      const page = normalise(PAGE);
      const exact = parsed.data.facts.filter((fact) => page.includes(normalise(fact.quote)));
      const passed = exact.length === parsed.data.facts.length;
      return {
        passed,
        score: exact.length / parsed.data.facts.length,
        note: `${String(exact.length)}/${String(parsed.data.facts.length)} quotes exact`,
        failure: passed ? null : "wrong_answer",
      };
    }
    case "tools": {
      const weather = outcome.toolCalls.find((entry) => entry.name === "get_weather");
      const currency = outcome.toolCalls.find((entry) => entry.name === "convert_currency");
      const w = argsOf(weather);
      const c = argsOf(currency);
      const weatherOk = typeof w.city === "string" && /lisbo/i.test(w.city);
      const currencyOk =
        Number(c.amount) === 250 &&
        String(c.from).toUpperCase() === "EUR" &&
        String(c.to).toUpperCase() === "USD";
      const extra = outcome.toolCalls.some((entry) => entry.name === "get_time");
      const score = (Number(weatherOk) + Number(currencyOk)) / 2 - (extra ? 0.25 : 0);
      const passed = weatherOk && currencyOk && !extra;
      const silent = outcome.toolCalls.length === 0 && outcome.text.trim() === "";
      return {
        passed,
        score: Math.max(0, score),
        note: outcome.toolCalls.map((entry) => entry.name).join("+") || "no tool calls",
        failure: passed ? null : silent ? "empty" : "invalid_tool_call",
      };
    }
    case "writeup":
      return gradeWriteup(outcome, judges);
    case "reasoning": {
      const parsed = ReasoningSchema.safeParse(extractJson(outcome.text));
      if (!parsed.success) return unparsed(outcome);
      const passed = parsed.data.answer === REASONING_ANSWER;
      return {
        passed,
        score: Number(passed),
        note: `answer ${String(parsed.data.answer)}`,
        failure: passed ? null : "wrong_answer",
      };
    }
  }
}

export function median(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] ?? null;
}
