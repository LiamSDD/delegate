import {
  agentVisitorKey,
  recallAgentMemories,
  rememberAgentFacts,
} from "@delegate/db/custom-agents";
import type { AgentMemoryAccess } from "@delegate/runtime";

import type { AppDatabase } from "../db";
import type { GuestSession } from "../session";

export function agentMemoryAccess(
  app: AppDatabase,
  session: GuestSession,
  now: () => Date = () => new Date(),
): AgentMemoryAccess {
  const tenant = { userId: session.userId, workspaceId: session.workspaceId };
  return {
    async recall({ agentId, visitor, settings, limit, query }) {
      const rows = await recallAgentMemories(app.db, tenant, {
        agentId,
        visitorKey: visitor === null ? null : agentVisitorKey(agentId, visitor),
        includeVisitor: settings.perVisitor,
        includeGlobal: settings.global,
        limit,
        now: now(),
        query,
      });
      return rows.map((row) => ({
        id: row.id,
        scope: row.scope,
        text: row.fact,
        updatedAt: row.updatedAt.toISOString(),
      }));
    },
    remember: ({ agentId, visitor, settings, runId, facts }) =>
      rememberAgentFacts(app.db, tenant, {
        agentId,
        visitorKey: visitor === null ? null : agentVisitorKey(agentId, visitor),
        runId,
        retentionDays: settings.retentionDays,
        facts,
        now: now(),
      }),
  };
}
