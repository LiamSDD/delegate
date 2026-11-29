import type { ApiDeps } from "../api";
import { secretBoxFromEnv, type SecretBox } from "../secrets";
import { projectDataPort, type ProjectDataPort } from "./data";
import { emailSenderFromEnv, type EmailSender } from "./email";
import { createFlowHttp, type FlowHttp } from "./http";
import { defaultFlowQueue, type FlowMessage, type FlowQueue } from "./queue";

export const FLOW_SLICE_MS = 240_000;
export const FLOW_POLL_MS = 1_000;

export interface FlowDeps {
  api: ApiDeps;
  now: () => Date;
  sleep: (ms: number) => Promise<void>;
  http: FlowHttp;
  secrets: () => SecretBox | null;
  queue: FlowQueue;
  email: EmailSender | null;
  data: () => ProjectDataPort | null;
  sliceMs: number;
  pollMs: number;
}

function realSleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

async function wakeInProcess(message: FlowMessage): Promise<void> {
  const [{ processFlowMessage }, { apiDeps }] = await Promise.all([
    import("./schedule"),
    import("../deps"),
  ]);
  const detached = (task: () => Promise<void>) => {
    task().catch((error: unknown) => {
      console.error("flow task failed", error instanceof Error ? error.name : "");
    });
  };
  await processFlowMessage(message, flowDeps({ ...apiDeps(), schedule: detached }));
}

export function flowQueueFromEnv(env: Record<string, string | undefined> = process.env): FlowQueue {
  return defaultFlowQueue(wakeInProcess, env);
}

export function flowDeps(
  api: ApiDeps,
  env: Record<string, string | undefined> = process.env,
  overrides: Partial<Omit<FlowDeps, "api">> = {},
): FlowDeps {
  return {
    api,
    now: () => api.now?.() ?? new Date(),
    sleep: realSleep,
    http: createFlowHttp(),
    secrets: () => secretBoxFromEnv(env),
    queue: defaultFlowQueue(wakeInProcess, env),
    email: emailSenderFromEnv(env),
    data: projectDataPort,
    sliceMs: FLOW_SLICE_MS,
    pollMs: FLOW_POLL_MS,
    ...overrides,
  };
}
