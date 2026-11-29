import { MESSAGE_SOURCES } from "@/lib/flows/graph";

import type { ApiDeps } from "../api";
import type { AppDatabase } from "../db";
import type { GuestSession } from "../session";

export const AGENT_RUN_ORIGINS = [...MESSAGE_SOURCES, "schedule", "task", "workflow"] as const;
export type AgentRunOrigin = (typeof AGENT_RUN_ORIGINS)[number];
export type MessageSource = (typeof MESSAGE_SOURCES)[number];

function isMessageSource(origin: AgentRunOrigin): origin is MessageSource {
  return (MESSAGE_SOURCES as readonly string[]).includes(origin);
}

export interface AgentRunInfo {
  agentId: string;
  runId: string;
  origin: AgentRunOrigin;
}

function quietly(label: string, work: () => Promise<unknown>): () => Promise<void> {
  return async () => {
    try {
      await work();
    } catch (error) {
      console.error(label, error instanceof Error ? error.name : "");
    }
  };
}

export function agentRunStarted(
  app: AppDatabase,
  session: GuestSession,
  info: AgentRunInfo & { message: string },
  deps: ApiDeps,
): void {
  const origin = info.origin;
  if (!isMessageSource(origin)) return;
  deps.schedule(
    quietly("message workflows failed", async () => {
      const { fireMessageWorkflows } = await import("./triggers");
      await fireMessageWorkflows(app, session, { ...info, source: origin }, deps);
    }),
  );
}

export async function agentRunSettled(
  app: AppDatabase,
  session: GuestSession,
  info: AgentRunInfo,
  deps: ApiDeps,
): Promise<void> {
  if (info.origin === "workflow" || info.origin === "task") return;
  await quietly("run event workflows failed", async () => {
    const { fireRunFinishedWorkflows } = await import("./triggers");
    await fireRunFinishedWorkflows(app, session, info, deps);
  })();
}
