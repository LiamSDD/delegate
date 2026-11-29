import type { ConnectorOption } from "@/components/studio/agents/builder/tool-picker";
import { isInteropEnabled } from "@/flags";

import { listConnectors } from "../connectors";
import type { AppDatabase } from "../db";
import type { GuestSession } from "../session";

export function isAgentBuilderOn(env: Record<string, string | undefined> = process.env): boolean {
  return isInteropEnabled("agentBuilder", env);
}

export function isAgentTriggersOn(env: Record<string, string | undefined> = process.env): boolean {
  return isInteropEnabled("agentTriggers", env);
}

export function isAgentStudioOn(env: Record<string, string | undefined> = process.env): boolean {
  return isInteropEnabled("agentBuilder", env) && isInteropEnabled("agentStudio", env);
}

export function isAgentEmbedOn(env: Record<string, string | undefined> = process.env): boolean {
  return isAgentStudioOn(env) && isInteropEnabled("agentEmbed", env);
}

export async function builderConnectors(
  app: AppDatabase,
  session: GuestSession,
): Promise<ConnectorOption[]> {
  const connectors = await listConnectors(app, session);
  return connectors.map((connector) => ({
    id: connector.id,
    name: connector.name,
    tools: connector.tools.map((tool) => ({
      name: tool.name,
      readOnly: tool.readOnly,
      withheld: tool.withheld,
    })),
  }));
}
