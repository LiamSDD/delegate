import { type RunEmitter } from "../agent/emitter";
import { type RunEvent, type RunEventDraft } from "../events";

export const YIELD_POLICY_ID = "durable-yield";
export const YIELD_TOOL = "run.yield";

export interface YieldProgress {
  settled: number;
  remaining: number;
  elapsedMs: number;
}

export function yieldMarkerDraft(runId: string, progress: YieldProgress): RunEventDraft {
  const seconds = Math.round(progress.elapsedMs / 1_000);
  return {
    runId,
    type: "policy.decided",
    payload: {
      tool: YIELD_TOOL,
      decision: "allow",
      policyId: YIELD_POLICY_ID,
      reason: `Planned hand-off after ${String(seconds)} s inside one invocation: ${String(progress.settled)} unit${progress.settled === 1 ? "" : "s"} kept, ${String(progress.remaining)} to run. The run continues in a new invocation.`,
    },
  };
}

export function isYieldMarker(event: Pick<RunEvent, "type" | "payload">): boolean {
  return (
    event.type === "policy.decided" &&
    (event.payload as { policyId?: unknown }).policyId === YIELD_POLICY_ID
  );
}

export function countYields(events: readonly Pick<RunEvent, "type" | "payload">[]): number {
  return events.filter(isYieldMarker).length;
}

export function endedWithYield(events: readonly Pick<RunEvent, "type" | "payload">[]): boolean {
  const last = events.at(-1);
  return last !== undefined && isYieldMarker(last);
}

export interface SliceClock {
  startedAt: number;
  sliceMs: number;
  now: () => number;
}

export function sliceExpired(clock: SliceClock): boolean {
  return clock.now() - clock.startedAt >= clock.sliceMs;
}

export interface GatedEmitter extends RunEmitter {
  close(): void;
}

export function gatedEmitter(inner: RunEmitter): GatedEmitter {
  let closed = false;
  return {
    emit: (event) => (closed ? Promise.resolve() : inner.emit(event)),
    queue: (event) => {
      if (!closed) inner.queue(event);
    },
    flush: () => inner.flush(),
    history: () => inner.history(),
    close: () => {
      closed = true;
    },
  };
}
