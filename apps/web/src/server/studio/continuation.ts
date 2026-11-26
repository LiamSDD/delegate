import type { ContinuationDriver } from "@delegate/studio";

export const READ_TRIGGERED_DRIVER = "read-triggered";

export function studioContinuation(): ContinuationDriver {
  return {
    name: READ_TRIGGERED_DRIVER,
    enqueue: () => Promise.resolve({ accepted: false }),
  };
}
