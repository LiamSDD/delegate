import { type AiFeature } from "@delegate/studio";

import { answerFromProject } from "./answer";
import { type StudioAiCall, type StudioAiResult } from "./context";
import { runAiFeature } from "./features";

export { STUDIO_AI_PROMPT_FILES } from "./prompt-files";
export {
  answerFromProject,
  ASSISTANT_DESIGN,
  ASSISTANT_LIMITS,
  groundAnswer,
  refusalText,
  supportingQuote,
  type AnswerOptions,
} from "./answer";
export {
  STUDIO_AI_CALL_BUDGET,
  outputViolations,
  type StudioAiCall,
  type StudioAiFailure,
  type StudioAiPromptKey,
  type StudioAiPrompts,
  type StudioAiResult,
} from "./context";
export {
  checkFeatureOutput,
  featureOutput,
  featureReplySchema,
  featureTemplateValues,
  fillTemplate,
  runAiFeature,
} from "./features";
export {
  AI_GATEWAY_BODY_MAX_BYTES,
  AI_PREFLIGHT_MAX_AGE_SECONDS,
  GATEWAY_GUARDS,
  aiQuotaTakes,
  aiUsageToday,
  createStudioAiGateway,
  featureFor,
  featureInputMax,
  gatewayError,
  gatewayPreflight,
  gatewayHeaders,
  gatewayResponse,
  type AiProjectSource,
  type AiRunRequest,
  type AiUsageToday,
  type GatewayGuard,
  type GatewayOutcome,
  type GatewayRequestContext,
  type StudioAiGateway,
  type StudioAiGatewayDeps,
} from "./gateway";
export {
  KNOWLEDGE_LIMITS,
  chunkSpec,
  createProjectKnowledge,
  retrieveChunks,
  type ProjectRetrieval,
  type RetrievedProjectChunk,
} from "./knowledge";

export function isStudioAssistantReady(): boolean {
  return true;
}

export function runStudioAi(
  call: StudioAiCall & { feature: AiFeature | null },
): Promise<StudioAiResult> {
  return call.feature === null
    ? answerFromProject(call)
    : runAiFeature({ ...call, feature: call.feature });
}
