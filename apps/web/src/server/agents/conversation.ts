import { runEvents, runs, withTenant } from "@delegate/db";
import {
  AGENT_REPLY_KIND,
  type AgentHistoryAccess,
  type AgentHistoryTurn,
  AgentReplySchema,
} from "@delegate/runtime";
import { and, desc, eq, inArray, lte, ne, sql } from "drizzle-orm";
import { z } from "zod";

import { AGENT_MISSION_ID } from "@/lib/m2-contract";

import type { AppDatabase } from "../db";
import type { GuestSession } from "../session";

const RunRow = z.object({ id: z.uuid(), message: z.string().nullable() });
const ReplyRow = z.object({ runId: z.uuid(), seq: z.number().int(), payload: z.unknown() });
const ReplyPayload = z.object({ kind: z.literal(AGENT_REPLY_KIND), content: AgentReplySchema });

export function agentHistoryAccess(app: AppDatabase, session: GuestSession): AgentHistoryAccess {
  return (query) =>
    withTenant(app.db, session.userId, async (tx) => {
      const [current] = await tx
        .select({ createdAt: runs.createdAt })
        .from(runs)
        .where(and(eq(runs.id, query.beforeRunId), eq(runs.workspaceId, session.workspaceId)));
      if (current === undefined) return [];
      const rows = await tx
        .select({ id: runs.id, message: sql<string | null>`${runs.input}->>'message'` })
        .from(runs)
        .where(
          and(
            eq(runs.workspaceId, session.workspaceId),
            eq(runs.mission, AGENT_MISSION_ID),
            eq(runs.status, "completed"),
            ne(runs.id, query.beforeRunId),
            lte(runs.createdAt, current.createdAt),
            sql`${runs.input}->>'agentId' = ${query.agentId}`,
            sql`${runs.input}->>'contextId' = ${query.contextId}`,
            sql`coalesce(${runs.input}->>'channel', 'chat') = ${query.channel}`,
            sql`coalesce(${runs.input}->>'visitor', '') = ${query.visitor ?? ""}`,
          ),
        )
        .orderBy(desc(runs.createdAt))
        .limit(Math.max(1, Math.min(query.limit, 60)));
      const found = rows.map((row) => RunRow.parse(row));
      if (found.length === 0) return [];
      const replies = await tx
        .select({ runId: runEvents.runId, seq: runEvents.seq, payload: runEvents.payload })
        .from(runEvents)
        .where(
          and(
            eq(runEvents.workspaceId, session.workspaceId),
            inArray(
              runEvents.runId,
              found.map((row) => row.id),
            ),
            eq(runEvents.type, "artifact.created"),
            sql`${runEvents.payload}->>'kind' = ${AGENT_REPLY_KIND}`,
          ),
        );
      const replyOf = new Map<string, { seq: number; text: string }>();
      for (const raw of replies) {
        const row = ReplyRow.parse(raw);
        const payload = ReplyPayload.safeParse(row.payload);
        if (!payload.success) continue;
        const known = replyOf.get(row.runId);
        if (known === undefined || known.seq < row.seq)
          replyOf.set(row.runId, { seq: row.seq, text: payload.data.content.text });
      }
      return found
        .flatMap((row): AgentHistoryTurn[] => {
          const reply = replyOf.get(row.id);
          if (reply === undefined || row.message === null) return [];
          return [{ runId: row.id, message: row.message, reply: reply.text }];
        })
        .reverse();
    });
}
