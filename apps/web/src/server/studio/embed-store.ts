import { approvals, auditLog, runs, withTenant } from "@delegate/db";
import { createDbEmbedStore } from "@delegate/db/studio-embeds";
import {
  EMBED_LIMITS,
  EmbedApprovalActionSchema,
  STUDIO_EMBED_MISSION_ID,
  type Embed,
  type EmbedApprovalDesk,
  type EmbedStore,
  type PublicApprovalDecision,
} from "@delegate/studio";
import { and, desc, eq, sql } from "drizzle-orm";
import { z } from "zod";

import type { AppDatabase } from "../db";
import type { RunContext } from "../runs";
import type { GuestSession } from "../session";
import { DecisionDetailsSchema, recordPublicDecision, type DecisionDetails } from "./public-store";

export const EMBED_DECISION_ACTION = "studio.embed.decision";

export const StoredEmbedApprovalSchema = EmbedApprovalActionSchema.extend({
  publicOrigin: z.string().min(1).max(300),
  paths: z.array(z.string().min(1).max(256)).max(EMBED_LIMITS.maxFiles),
});
export type StoredEmbedApproval = z.infer<typeof StoredEmbedApprovalSchema>;

export function embedStore(app: AppDatabase, session: GuestSession): EmbedStore {
  return createDbEmbedStore(app.db, {
    userId: session.userId,
    workspaceId: session.workspaceId,
  });
}

export interface PendingEmbedApproval {
  rowId: string;
  status: "pending" | "approved" | "rejected" | "expired";
  action: StoredEmbedApproval;
}

export async function embedApprovalOf(
  app: AppDatabase,
  userId: string,
  runId: string,
): Promise<PendingEmbedApproval | null> {
  if (!z.uuid().safeParse(runId).success) return null;
  const rows = await withTenant(app.db, userId, (tx) =>
    tx
      .select({ id: approvals.id, status: approvals.status, action: approvals.action })
      .from(approvals)
      .where(eq(approvals.runId, runId))
      .orderBy(desc(approvals.requestedAt)),
  );
  for (const row of rows) {
    const action = StoredEmbedApprovalSchema.safeParse(row.action);
    if (action.success) return { rowId: row.id, status: row.status, action: action.data };
  }
  return null;
}

const FoundRowsSchema = z.object({ rows: z.array(z.unknown()) });

export async function isEmbeddableVersion(
  app: AppDatabase,
  session: GuestSession,
  embed: Pick<Embed, "projectId" | "workspaceId">,
  versionId: string,
): Promise<boolean> {
  if (!z.uuid().safeParse(versionId).success) return false;
  const result = await withTenant(app.db, session.userId, (tx) =>
    tx.execute(sql`
      select 1 from studio_versions v
      where v.id = ${versionId}::uuid and v.project_id = ${embed.projectId}::uuid
        and v.workspace_id = ${embed.workspaceId}::uuid and v.status <> 'scaffold'
      union all
      select 1 from studio_code_versions v
      join studio_code_projects p on p.id = v.project_id
      where v.id = ${versionId}::uuid and v.project_id = ${embed.projectId}::uuid
        and v.workspace_id = ${embed.workspaceId}::uuid
        and v.status in ('verified', 'partial') and v.build_hash is not null
        and p.template_id = 'vite-react'
    `),
  );
  return FoundRowsSchema.parse(result).rows.length > 0;
}

export const EmbedRunInputSchema = z.object({ embedId: z.uuid(), versionId: z.uuid() });

export interface EmbedRunRecord {
  runId: string;
  workspaceId: string;
  input: z.infer<typeof EmbedRunInputSchema>;
}

export async function latestEmbedRun(
  app: AppDatabase,
  session: GuestSession,
  embedId: string,
): Promise<EmbedRunRecord | null> {
  if (!z.uuid().safeParse(embedId).success) return null;
  const [row] = await withTenant(app.db, session.userId, (tx) =>
    tx
      .select({ id: runs.id, workspaceId: runs.workspaceId, input: runs.input })
      .from(runs)
      .where(
        and(
          eq(runs.mission, STUDIO_EMBED_MISSION_ID),
          eq(runs.workspaceId, session.workspaceId),
          sql`${runs.input}->>'embedId' = ${embedId}`,
          sql`${runs.input} ? 'versionId'`,
        ),
      )
      .orderBy(desc(runs.createdAt))
      .limit(1),
  );
  if (row === undefined) return null;
  const input = EmbedRunInputSchema.safeParse(row.input);
  return input.success ? { runId: row.id, workspaceId: row.workspaceId, input: input.data } : null;
}

export function recordEmbedDecision(
  app: AppDatabase,
  ctx: RunContext,
  rowId: string,
  details: DecisionDetails,
): Promise<void> {
  return recordPublicDecision(app, ctx, rowId, details, EMBED_DECISION_ACTION);
}

export function embedApprovalDesk(app: AppDatabase, ctx: RunContext): EmbedApprovalDesk {
  const find = async (approvalId: string) => {
    const rows = await withTenant(app.db, ctx.userId, (tx) =>
      tx
        .select({ id: approvals.id, status: approvals.status, action: approvals.action })
        .from(approvals)
        .where(eq(approvals.runId, ctx.runId)),
    );
    return rows.find(
      (row) => StoredEmbedApprovalSchema.safeParse(row.action).data?.approvalId === approvalId,
    );
  };
  return {
    async open(request) {
      if ((await find(request.approvalId)) !== undefined) return;
      const { stepId, ...rest } = request;
      const action = StoredEmbedApprovalSchema.parse({ ...rest, paths: [...rest.paths] });
      await withTenant(app.db, ctx.userId, (tx) =>
        tx.insert(approvals).values({
          runId: ctx.runId,
          workspaceId: ctx.workspaceId,
          stepId,
          action,
        }),
      );
    },
    async decision(approvalId): Promise<PublicApprovalDecision | null> {
      const row = await find(approvalId);
      if (row === undefined || row.status === "pending") return null;
      const [entry] = await withTenant(app.db, ctx.userId, (tx) =>
        tx
          .select({ details: auditLog.details })
          .from(auditLog)
          .where(and(eq(auditLog.approvalId, row.id), eq(auditLog.action, EMBED_DECISION_ACTION)))
          .orderBy(desc(auditLog.id))
          .limit(1),
      );
      const details = DecisionDetailsSchema.safeParse(entry?.details);
      if (details.success)
        return {
          decision: details.data.decision,
          decidedBy: details.data.actor,
          ...(details.data.reason === undefined ? {} : { reason: details.data.reason }),
        };
      return {
        decision: row.status === "approved" ? "approved" : "rejected",
        decidedBy: { type: "system", id: "studio-embed-approval" },
      };
    },
  };
}
