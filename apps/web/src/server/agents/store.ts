import {
  AgentLimitError,
  AgentNotFoundError,
  AgentSlugTakenError,
  AgentVersionConflictError,
  archiveCustomAgent,
  createCustomAgent,
  type CustomAgent,
  getCustomAgent,
  listCustomAgents,
  rotateAgentWebhookToken,
  updateCustomAgent,
} from "@delegate/db/custom-agents";
import type { AgentSpec } from "@delegate/runtime";

import type { AppDatabase } from "../db";
import type { GuestSession } from "../session";

export {
  AgentLimitError,
  AgentNotFoundError,
  AgentSlugTakenError,
  AgentVersionConflictError,
  type CustomAgent,
};

export interface AgentStore {
  list(): Promise<CustomAgent[]>;
  get(ref: string): Promise<CustomAgent | null>;
  create(spec: AgentSpec): Promise<CustomAgent>;
  update(id: string, spec: AgentSpec, version: number): Promise<CustomAgent>;
  archive(id: string): Promise<boolean>;
  rotateWebhookToken(id: string): Promise<string>;
}

export function agentStore(app: AppDatabase, session: GuestSession): AgentStore {
  const tenant = { userId: session.userId, workspaceId: session.workspaceId };
  return {
    list: () => listCustomAgents(app.db, tenant),
    async get(ref) {
      const agent = await getCustomAgent(app.db, tenant, ref);
      return agent?.status === "active" ? agent : null;
    },
    create: (spec) => createCustomAgent(app.db, tenant, spec),
    update: (id, spec, version) => updateCustomAgent(app.db, tenant, id, spec, version),
    archive: (id) => archiveCustomAgent(app.db, tenant, id),
    rotateWebhookToken: (id) => rotateAgentWebhookToken(app.db, tenant, id),
  };
}
