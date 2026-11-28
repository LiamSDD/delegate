import { redactSecrets, type RunEventDraft } from "@delegate/runtime";

import type { EventDraft } from "./runs";

function redactDeep(value: unknown, secrets: readonly string[]): unknown {
  if (typeof value === "string") return redactSecrets(value, secrets);
  if (Array.isArray(value)) return value.map((item) => redactDeep(item, secrets));
  if (typeof value === "object" && value !== null)
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, redactDeep(item, secrets)]),
    );
  return value;
}

export function adaptRuntimeEmit(
  runId: string,
  sink: (draft: EventDraft) => Promise<void>,
  secrets: readonly string[] = [],
): (draft: RunEventDraft) => Promise<void> {
  return (draft) => {
    if (draft.runId !== runId) {
      return Promise.reject(
        new Error(`runtime emitted an event for run ${draft.runId} inside run ${runId}`),
      );
    }
    return sink({
      type: draft.type,
      payload: secrets.length === 0 ? draft.payload : redactDeep(draft.payload, secrets),
      ...(draft.stepId === undefined ? {} : { stepId: draft.stepId }),
      ...(draft.agentId === undefined ? {} : { agentId: draft.agentId }),
    });
  };
}
