import {
  AI_OUTPUT_MAX_TOKENS,
  AiOutputSchema,
  canonicalJson,
  type AiFeature,
  type AiOutput,
} from "@delegate/studio";
import { z } from "zod";

import { callStructured } from "../../agent/structured";
import { type PromptFile } from "../../prompts";
import {
  asData,
  modelFailure,
  outputViolations,
  studioAiContext,
  studioAiPrompt,
  type StudioAiCall,
  type StudioAiPromptKey,
  type StudioAiResult,
} from "./context";

const PROMPT_KEY: Record<AiFeature["kind"], StudioAiPromptKey> = {
  summarise: "studioAiSummarise",
  classify: "studioAiClassify",
  draft: "studioAiDraft",
  extract: "studioAiExtract",
};

const LENGTH_RULES = {
  sentence: "one sentence of at most 30 words.",
  short: "two or three sentences, at most 80 words.",
  bullets: 'three to five bullet points, each on its own line starting with "- ".',
} as const;

const PURPOSE_RULES = {
  reply: "a reply the visitor can send in answer to the message their notes describe.",
  description: "a short description of the thing their notes describe, for a page or listing.",
  message: "a short message the visitor can send to someone, built from their notes.",
  outline: 'an outline: a title line, then four to eight short lines starting with "- ".',
} as const;

export function featureTemplateValues(feature: AiFeature): Record<string, string> {
  switch (feature.kind) {
    case "summarise":
      return { length_rule: LENGTH_RULES[feature.length] };
    case "classify":
      return {
        labels: [...new Set(feature.labels)]
          .map((label) => `- ${JSON.stringify(label)}`)
          .join("\n"),
      };
    case "draft":
      return { purpose_rule: PURPOSE_RULES[feature.purpose], tone: feature.tone };
    case "extract":
      return { fields: feature.fields.map((field) => `- ${field}`).join("\n") };
  }
}

export function fillTemplate(prompt: PromptFile, values: Record<string, string>): string {
  return prompt.body.replace(/\{\{([a-z_]+)\}\}/g, (whole, name: string) => values[name] ?? whole);
}

export type FeatureReply =
  | { text: string }
  | { label: string; confidence: "low" | "medium" | "high" }
  | { fields: Record<string, string | null> };

export function featureReplySchema(feature: AiFeature): z.ZodType<FeatureReply> {
  switch (feature.kind) {
    case "summarise":
      return z.strictObject({ text: z.string().trim().min(1).max(2_000) });
    case "draft":
      return z.strictObject({ text: z.string().trim().min(1).max(4_000) });
    case "classify": {
      const [first = "", ...rest] = [...new Set(feature.labels)];
      return z.strictObject({
        label: z.enum([first, ...rest]),
        confidence: z.enum(["low", "medium", "high"]),
      });
    }
    case "extract":
      return z.strictObject({
        fields: z.strictObject(
          Object.fromEntries(
            feature.fields.map((field) => [field, z.string().trim().max(400).nullable()]),
          ),
        ),
      });
  }
}

export function featureOutput(feature: AiFeature, reply: FeatureReply): AiOutput | null {
  if (feature.kind === "classify")
    return "label" in reply
      ? { kind: "classify", label: reply.label, confidence: reply.confidence }
      : null;
  if (feature.kind === "extract")
    return "fields" in reply
      ? {
          kind: "extract",
          fields: Object.fromEntries(
            feature.fields.map((field) => {
              const value = reply.fields[field];
              return [field, typeof value === "string" && value !== "" ? value : null];
            }),
          ),
        }
      : null;
  return "text" in reply ? { kind: feature.kind, text: reply.text } : null;
}

export function featureMatchesSpec(call: StudioAiCall, feature: AiFeature): boolean {
  const declared = call.spec.aiFeatures.find((entry) => entry.id === feature.id);
  return declared !== undefined && canonicalJson(declared) === canonicalJson(feature);
}

function outputText(output: AiOutput): string {
  switch (output.kind) {
    case "summarise":
    case "draft":
    case "answer":
      return output.text;
    case "classify":
      return output.label;
    case "extract":
      return Object.values(output.fields)
        .filter((value) => value !== null)
        .join("\n");
  }
}

export function checkFeatureOutput(feature: AiFeature, output: AiOutput, input: string): string[] {
  const parsed = AiOutputSchema.safeParse(output);
  if (!parsed.success || parsed.data.kind !== feature.kind)
    return ["the output does not match the feature's kind"];
  if (
    output.kind === "classify" &&
    feature.kind === "classify" &&
    !feature.labels.includes(output.label)
  )
    return [`label ${JSON.stringify(output.label)} is not one of the declared labels`];
  if (output.kind === "extract" && feature.kind === "extract") {
    const extra = Object.keys(output.fields).filter((field) => !feature.fields.includes(field));
    if (extra.length > 0) return [`undeclared fields ${extra.join(", ")}`];
  }
  return outputViolations(outputText(output), input);
}

export async function runAiFeature(
  call: StudioAiCall & { feature: AiFeature },
): Promise<StudioAiResult> {
  const { feature } = call;
  const input = call.input.trim();
  if (!featureMatchesSpec(call, feature))
    return { ok: false, code: "refused", detail: "the feature is not declared in the stored spec" };
  if (input === "" || input.length > feature.inputMaxChars)
    return { ok: false, code: "refused", detail: "input length" };
  const [prompt, ctx] = await Promise.all([
    studioAiPrompt(call, PROMPT_KEY[feature.kind]),
    studioAiContext(call, `studio-ai.${feature.kind}`),
  ]);
  let result;
  try {
    result = await callStructured(ctx, {
      role: "fast",
      stepId: `studio-ai.${feature.id}`,
      system: fillTemplate(prompt, featureTemplateValues(feature)),
      user: `<visitor_input>\n${asData(input)}\n</visitor_input>`,
      schema: featureReplySchema(feature),
      maxTokens: AI_OUTPUT_MAX_TOKENS,
      temperature: feature.kind === "draft" ? 0.4 : 0,
    });
  } catch (error) {
    const failure = modelFailure(error);
    if (failure === null) throw error;
    return failure;
  }
  const last = result.calls[result.calls.length - 1];
  const servedBy = { provider: last?.provider ?? "unknown", model: last?.model ?? "unknown" };
  const output = featureOutput(feature, result.value);
  if (output === null) return { ok: false, code: "output_invalid", detail: "reply shape" };
  const violations = checkFeatureOutput(feature, output, input);
  if (violations.length > 0)
    return { ok: false, code: "output_invalid", detail: violations.join("; ") };
  return { ok: true, output, servedBy };
}
