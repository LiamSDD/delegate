import { defaultPolicy } from "@delegate/policy";
import { type AiErrorCode, type AiOutput, type ProjectSpec } from "@delegate/studio";

import { RunAbortedError, createRunContext, type RunContext } from "../../agent/context";
import { createRunEmitter } from "../../agent/emitter";
import { ModelStreamError } from "../../agent/model-call";
import { StructuredOutputError } from "../../agent/structured";
import { Budget, BudgetExceededError, type RunBudgetLimits } from "../../budget";
import { parseModelsConfig, type ChainEntry, type ModelsConfig } from "../../models";
import { type PromptFile } from "../../prompts";
import { type ModelProvider } from "../../providers/types";
import { NoModelAvailableError } from "../../router";
import { STUDIO_AI_PROMPT_FILES } from "./prompt-files";

export type StudioAiPromptKey = keyof typeof STUDIO_AI_PROMPT_FILES | "answer";
export type StudioAiPrompts = Record<StudioAiPromptKey, PromptFile>;

export interface StudioAiCall {
  spec: ProjectSpec;
  input: string;
  env: Record<string, string | undefined>;
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
  modelsConfig?: unknown;
  prompts?: Partial<StudioAiPrompts>;
  createProvider?: (entry: ChainEntry) => ModelProvider;
  now?: () => Date;
  sleep?: (ms: number) => Promise<void>;
}

export type StudioAiFailure = Extract<AiErrorCode, "refused" | "output_invalid" | "at_capacity">;

export type StudioAiResult =
  | { ok: true; output: AiOutput; servedBy: { provider: string; model: string } }
  | { ok: false; code: StudioAiFailure; detail?: string };

export const STUDIO_AI_CALL_BUDGET: RunBudgetLimits = { maxTokens: 12_000, maxMicroUsd: 0 };

const PROMPT_FILES: Record<StudioAiPromptKey, string> = {
  ...STUDIO_AI_PROMPT_FILES,
  answer: "assistant.answer.v1.md",
};

interface ServerDefaults {
  loadModelsConfig: (override?: unknown) => ModelsConfig;
  loadPrompt: (file: string) => PromptFile;
  createServerProvider: (
    entry: ChainEntry,
    env: Record<string, string | undefined>,
    fetchImpl?: typeof fetch,
  ) => ModelProvider;
}

async function serverDefaults(): Promise<ServerDefaults> {
  return import("../../server");
}

export async function studioAiPrompt(
  call: StudioAiCall,
  key: StudioAiPromptKey,
): Promise<PromptFile> {
  return call.prompts?.[key] ?? (await serverDefaults()).loadPrompt(PROMPT_FILES[key]);
}

async function providerFactory(call: StudioAiCall): Promise<(entry: ChainEntry) => ModelProvider> {
  if (call.createProvider !== undefined) return call.createProvider;
  const { createServerProvider } = await serverDefaults();
  return (entry) => createServerProvider(entry, call.env, call.fetchImpl);
}

export async function studioAiContext(call: StudioAiCall, label: string): Promise<RunContext> {
  const config =
    call.modelsConfig === undefined
      ? (await serverDefaults()).loadModelsConfig()
      : parseModelsConfig(call.modelsConfig);
  const createProvider = await providerFactory(call);
  return createRunContext({
    runId: `studio-ai-${call.spec.projectId}`,
    workspaceId: "studio-ai",
    audience: "public-demo",
    classification: "public",
    config,
    env: call.env,
    emitter: createRunEmitter(() => Promise.resolve()),
    budget: new Budget({ run: STUDIO_AI_CALL_BUDGET }),
    policies: [defaultPolicy],
    createProvider,
    environment: "server",
    latency: "interactive",
    missionId: label,
    ...(call.now === undefined ? {} : { now: call.now }),
    ...(call.sleep === undefined ? {} : { sleep: call.sleep }),
    ...(call.signal === undefined ? {} : { signal: call.signal }),
  });
}

export function modelFailure(error: unknown): StudioAiResult | null {
  if (error instanceof StructuredOutputError)
    return error.issues === "refusal"
      ? { ok: false, code: "refused" }
      : { ok: false, code: "output_invalid", detail: error.issues.slice(0, 300) };
  if (
    error instanceof NoModelAvailableError ||
    error instanceof ModelStreamError ||
    error instanceof BudgetExceededError ||
    error instanceof RunAbortedError
  )
    return { ok: false, code: "at_capacity" };
  return null;
}

const DELIMITED_TAGS = /<(\/?)(visitor_input|source|question)/gi;

export function asData(text: string): string {
  return text.replace(DELIMITED_TAGS, "[$1$2");
}

const LINK = /\b(?:https?:\/\/|www\.)[^\s<>"')\]]+|[\w.+-]+@[\w-]+(?:\.[\w-]+)+/gi;
const MARKUP = /<\/?[a-z][a-z0-9-]*(?:\s[^>]*)?>|\[[^\]]*\]\([^)]*\)|javascript:/i;

export function outputViolations(output: string, allowed: string): string[] {
  const haystack = allowed.toLowerCase();
  const violations: string[] = [];
  for (const match of output.matchAll(LINK)) {
    const link = match[0].replace(/[.,;:!?]+$/, "");
    if (!haystack.includes(link.toLowerCase()))
      violations.push(`a link or address the source does not contain: ${link.slice(0, 120)}`);
  }
  if (MARKUP.test(output)) violations.push("markup or a Markdown link");
  return violations;
}
