import { z } from "zod";

import { onVercelDeployment } from "../studio/continuation";

export const FLOWS_TOPIC = "agent-flows";
export const FLOWS_MIN_DELAY_SECONDS = 1;
export const FLOWS_MAX_DELAY_SECONDS = 7 * 24 * 60 * 60 - 120;
export const FLOWS_RETENTION_SECONDS = 7 * 24 * 60 * 60;
const MAX_TIMER_MS = 2_147_000_000;

export const FlowMessageSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("run"), runId: z.uuid(), wake: z.int().min(0).max(1_000_000) }),
  z.strictObject({
    kind: z.literal("tick"),
    target: z.enum(["task", "workflow", "agent"]),
    id: z.uuid(),
    dueAt: z.iso.datetime({ offset: true }),
  }),
  z.strictObject({
    kind: z.literal("webhook"),
    workspaceId: z.uuid(),
    userId: z.uuid(),
    dueAt: z.iso.datetime({ offset: true }),
  }),
]);
export type FlowMessage = z.infer<typeof FlowMessageSchema>;

export function flowMessageKey(message: FlowMessage): string {
  if (message.kind === "run") return `flows-run:${message.runId}:${String(message.wake)}`;
  if (message.kind === "webhook")
    return `flows-webhook:${message.workspaceId}:${String(Date.parse(message.dueAt))}`;
  return `flows-tick:${message.target}:${message.id}:${String(Date.parse(message.dueAt))}`;
}

export interface FlowQueue {
  name: "vercel-queue" | "in-process-timer";
  enqueue(message: FlowMessage, notBefore?: Date): Promise<void>;
}

export type FlowQueueSend = (
  topic: string,
  payload: FlowMessage,
  options: { delaySeconds: number; idempotencyKey: string; retentionSeconds: number },
) => Promise<unknown>;

export function delaySecondsUntil(notBefore: Date | undefined, now: number): number {
  if (notBefore === undefined) return FLOWS_MIN_DELAY_SECONDS;
  const seconds = Math.ceil((notBefore.getTime() - now) / 1000);
  return Math.min(FLOWS_MAX_DELAY_SECONDS, Math.max(FLOWS_MIN_DELAY_SECONDS, seconds));
}

export function vercelFlowQueue(
  loadSend: () => Promise<FlowQueueSend>,
  now: () => number = Date.now,
): FlowQueue {
  return {
    name: "vercel-queue",
    async enqueue(message, notBefore) {
      const send = await loadSend();
      await send(FLOWS_TOPIC, FlowMessageSchema.parse(message), {
        delaySeconds: delaySecondsUntil(notBefore, now()),
        idempotencyKey: flowMessageKey(message),
        retentionSeconds: FLOWS_RETENTION_SECONDS,
      });
    },
  };
}

export type FlowWake = (message: FlowMessage) => Promise<void>;

export function timerFlowQueue(
  wake: FlowWake,
  now: () => number = Date.now,
  setTimer: (run: () => void, ms: number) => void = (run, ms) => {
    setTimeout(run, ms).unref();
  },
): FlowQueue {
  const pending = new Set<string>();
  return {
    name: "in-process-timer",
    enqueue(message, notBefore) {
      const key = flowMessageKey(message);
      if (pending.has(key)) return Promise.resolve();
      pending.add(key);
      const wait = Math.min(
        MAX_TIMER_MS,
        Math.max(FLOWS_MIN_DELAY_SECONDS * 1000, (notBefore?.getTime() ?? 0) - now()),
      );
      setTimer(() => {
        pending.delete(key);
        wake(message).catch((error: unknown) => {
          console.error("flow wake failed", error instanceof Error ? error.name : "");
        });
      }, wait);
      return Promise.resolve();
    },
  };
}

async function loadVercelSend(): Promise<FlowQueueSend> {
  const queue = await import("@vercel/queue");
  return (topic, payload, options) => queue.send(topic, payload, options);
}

const holder = globalThis as typeof globalThis & { __delegateFlowTimer?: FlowQueue };

export function defaultFlowQueue(
  wake: FlowWake,
  env: { VERCEL?: string | undefined; NODE_ENV?: string | undefined } = process.env,
): FlowQueue {
  if (onVercelDeployment(env)) return vercelFlowQueue(loadVercelSend);
  holder.__delegateFlowTimer ??= timerFlowQueue(wake);
  return holder.__delegateFlowTimer;
}
