import type { ContinuationDriver, ContinuationRequest } from "@delegate/studio";
import { z } from "zod";

import { isStudioEnabled, STUDIO, type StudioEnv, type StudioFeature } from "@/flags";

type StudioFlags = Readonly<Record<StudioFeature, boolean>>;

export const READ_TRIGGERED_DRIVER = "read-triggered";
export const TIMER_DRIVER = "in-process-timer";
export const QUEUE_DRIVER = "vercel-queue";

export const CONTINUATION_TOPIC = "studio-continuation";
export const CONTINUATION_DELAY_SECONDS = 3;
export const CONTINUATION_RETENTION_SECONDS = 3_600;
export const CONTINUATION_BUSY_RETRIES = 3;

export const ContinuationMessageSchema = z.strictObject({
  runId: z.uuid(),
  reason: z.enum(["yield", "stalled"]),
  attempt: z.int().min(1).max(1_000),
});
export type ContinuationMessage = z.infer<typeof ContinuationMessageSchema>;

export type ContinueOutcome = "continued" | "busy" | "not_continuable";

export type ContinuationEnv = StudioEnv & {
  VERCEL?: string | undefined;
};

export type ContinuationDriverName =
  typeof READ_TRIGGERED_DRIVER | typeof TIMER_DRIVER | typeof QUEUE_DRIVER;

export function continuationMessage(request: ContinuationRequest): ContinuationMessage {
  return ContinuationMessageSchema.parse({
    runId: request.runId,
    reason: request.reason,
    attempt: request.attempt,
  });
}

export function continuationKey(message: ContinuationMessage): string {
  return `studio-continue:${message.runId}:${String(message.attempt)}`;
}

export function onVercelDeployment(env: ContinuationEnv): boolean {
  return env.VERCEL === "1" && env.NODE_ENV === "production";
}

export function continuationDriverName(
  env: ContinuationEnv,
  flags: StudioFlags = STUDIO,
): ContinuationDriverName {
  if (!isStudioEnabled(env, "queueContinuation", flags)) return READ_TRIGGERED_DRIVER;
  return onVercelDeployment(env) ? QUEUE_DRIVER : TIMER_DRIVER;
}

export function readTriggeredDriver(): ContinuationDriver {
  return {
    name: READ_TRIGGERED_DRIVER,
    enqueue: () => Promise.resolve({ accepted: false }),
  };
}

export type Wake = (message: ContinuationMessage) => Promise<ContinueOutcome>;

export interface TimerDriverOptions {
  wake: Wake;
  delayMs?: number;
  setTimer?: (run: () => void, ms: number) => void;
  now?: () => number;
}

function unrefTimer(run: () => void, ms: number): void {
  const timer = setTimeout(run, ms);
  timer.unref();
}

export function timerDriver(options: TimerDriverOptions): ContinuationDriver {
  const pending = new Set<string>();
  const delayMs = options.delayMs ?? CONTINUATION_DELAY_SECONDS * 1_000;
  const setTimer = options.setTimer ?? unrefTimer;
  const now = options.now ?? Date.now;
  const fire = (message: ContinuationMessage, key: string, tries: number) => {
    options.wake(message).then(
      (outcome) => {
        if (outcome === "busy" && tries < CONTINUATION_BUSY_RETRIES) {
          setTimer(() => {
            fire(message, key, tries + 1);
          }, delayMs);
          return;
        }
        pending.delete(key);
      },
      (error: unknown) => {
        pending.delete(key);
        console.error(
          "studio continuation failed",
          message.runId,
          error instanceof Error ? error.name : "unknown",
        );
      },
    );
  };
  return {
    name: TIMER_DRIVER,
    enqueue: (request) =>
      Promise.resolve().then(() => {
        const message = continuationMessage(request);
        const key = continuationKey(message);
        if (pending.has(key)) return { accepted: false };
        pending.add(key);
        const wait =
          request.notBefore === undefined
            ? delayMs
            : Math.max(delayMs, request.notBefore.getTime() - now());
        setTimer(() => {
          fire(message, key, 0);
        }, wait);
        return { accepted: true };
      }),
  };
}

export interface QueueSendOptions {
  delaySeconds: number;
  idempotencyKey: string;
  retentionSeconds: number;
}

export type QueueSend = (
  topic: string,
  payload: ContinuationMessage,
  options: QueueSendOptions,
) => Promise<unknown>;

export function queueDriver(loadSend: () => Promise<QueueSend>): ContinuationDriver {
  return {
    name: QUEUE_DRIVER,
    enqueue: async (request) => {
      const message = continuationMessage(request);
      const send = await loadSend();
      const wait =
        request.notBefore === undefined
          ? CONTINUATION_DELAY_SECONDS
          : Math.ceil((request.notBefore.getTime() - Date.now()) / 1_000);
      await send(CONTINUATION_TOPIC, message, {
        delaySeconds: Math.min(
          CONTINUATION_RETENTION_SECONDS - 60,
          Math.max(CONTINUATION_DELAY_SECONDS, wait),
        ),
        idempotencyKey: continuationKey(message),
        retentionSeconds: CONTINUATION_RETENTION_SECONDS,
      });
      return { accepted: true };
    },
  };
}

async function loadVercelSend(): Promise<QueueSend> {
  const queue = await import("@vercel/queue");
  return (topic, payload, options) => queue.send(topic, payload, options);
}

function detached(task: () => Promise<void>): void {
  task().catch((error: unknown) => {
    console.error("studio continuation task failed", error instanceof Error ? error.name : "");
  });
}

const wakeInProcess: Wake = async (message) => {
  const [{ continueStudioRun }, { apiDeps }] = await Promise.all([
    import("./continuation-api"),
    import("../deps"),
  ]);
  const deps = { ...apiDeps(), schedule: detached };
  return continueStudioRun(await deps.app(), message, deps);
};

const holder = globalThis as typeof globalThis & {
  __delegateContinuationTimer?: ContinuationDriver;
};

export function studioContinuation(
  env: ContinuationEnv = process.env,
  flags: StudioFlags = STUDIO,
): ContinuationDriver {
  switch (continuationDriverName(env, flags)) {
    case READ_TRIGGERED_DRIVER:
      return readTriggeredDriver();
    case QUEUE_DRIVER:
      return queueDriver(loadVercelSend);
    case TIMER_DRIVER:
      holder.__delegateContinuationTimer ??= timerDriver({ wake: wakeInProcess });
      return holder.__delegateContinuationTimer;
  }
}
