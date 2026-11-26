import {
  StudioNotImplementedError,
  type AiErrorCode,
  type AiFeature,
  type AiOutput,
  type ProjectKnowledge,
  type ProjectSpec,
} from "@delegate/studio";

export { STUDIO_AI_PROMPT_FILES } from "./prompt-files";

export interface StudioAiCall {
  spec: ProjectSpec;
  input: string;
  env: Record<string, string | undefined>;
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
}

export type StudioAiResult =
  | { ok: true; output: AiOutput; servedBy: { provider: string; model: string } }
  | { ok: false; code: Extract<AiErrorCode, "refused" | "output_invalid" | "at_capacity"> };

export function isStudioAssistantReady(): boolean {
  return false;
}

export function createProjectKnowledge(): ProjectKnowledge {
  throw new StudioNotImplementedError("project knowledge");
}

export function answerFromProject(_call: StudioAiCall): Promise<StudioAiResult> {
  return Promise.reject(new StudioNotImplementedError("project assistant"));
}

export function runAiFeature(
  _call: StudioAiCall & { feature: AiFeature },
): Promise<StudioAiResult> {
  return Promise.reject(new StudioNotImplementedError("AI features"));
}
