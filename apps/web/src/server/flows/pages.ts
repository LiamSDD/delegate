import type { CustomAgent } from "@delegate/db/custom-agents";

import { isFlowsEnabled } from "@/flags";
import { triggerOf } from "@/lib/flows/graph";

import { AgentApiError, listAgents, readAgent } from "../agents/api";
import { isAgentBuilderOn } from "../agents/builder";
import type { AppDatabase } from "../db";
import type { GuestSession } from "../session";
import { projectDataPort } from "./data";
import { emailSenderFromEnv } from "./email";
import { listTasks } from "./tasks";
import { resolveEntry } from "./api";
import type { Workflow } from "./workflows";

export function isFlowsPageOn(
  feature: "tasks" | "workflows",
  env: Record<string, string | undefined> = process.env,
): boolean {
  return isAgentBuilderOn(env) && isFlowsEnabled(env, feature);
}

export async function pageAgent(
  app: AppDatabase,
  session: GuestSession,
  id: string,
): Promise<CustomAgent | null> {
  return readAgent(app, session, id).catch((error: unknown) => {
    if (error instanceof AgentApiError) return null;
    throw error;
  });
}

export interface PickerOptions {
  agents: { id: string; label: string }[];
  tasks: { id: string; label: string }[];
}

export async function pickerOptions(
  app: AppDatabase,
  session: GuestSession,
): Promise<PickerOptions> {
  const agents = await listAgents(app, session);
  const tasks = (
    await Promise.all(
      agents.map(async (agent) =>
        (await listTasks(app, session, agent.id)).map((task) => ({
          id: task.id,
          label: `${task.spec.title} (${agent.spec.name})`,
        })),
      ),
    )
  ).flat();
  return { agents: agents.map((agent) => ({ id: agent.id, label: agent.spec.name })), tasks };
}

export function flowCapabilities(env: Record<string, string | undefined> = process.env) {
  return { email: emailSenderFromEnv(env) !== null, data: projectDataPort() !== null };
}

export interface PublicForm {
  title: string;
  intro: string;
  fields: Extract<Workflow["trigger"], { kind: "form" }>["fields"];
}

export async function publicForm(app: AppDatabase, token: string): Promise<PublicForm | null> {
  if (!isFlowsEnabled(process.env, "workflows")) return null;
  const target = await resolveEntry(app, token);
  if (target === null) return null;
  const trigger = triggerOf(target.workflow.graph).trigger;
  if (trigger.kind !== "form") return null;
  return { title: trigger.title, intro: trigger.intro, fields: trigger.fields };
}
