import {
  type BuildItemOutcome,
  type BuildQueueEntry,
  type BuildQueueStore,
} from "@delegate/runtime";
import { and, eq, lte, sql } from "drizzle-orm";
import { z } from "zod";

import { withTenant, type Database, type TenantTx } from "./client";
import { BUILD_QUEUE_STATUSES, buildBatchItems, buildSources } from "./schema";

const QueueRowSchema = z.object({
  item_key: z.string(),
  position: z.coerce.number().int(),
  status: z.enum(BUILD_QUEUE_STATUSES),
  child_run_id: z.string().nullable(),
  attempts: z.coerce.number().int(),
  next_attempt_at: z.coerce.date(),
  created_at: z.coerce.date(),
});

const RowsSchema = <T extends z.ZodType>(row: T) => z.object({ rows: z.array(row) });

function entryOf(row: z.infer<typeof QueueRowSchema>): BuildQueueEntry {
  return {
    key: row.item_key,
    position: row.position,
    status: row.status,
    childRunId: row.child_run_id,
    attempts: row.attempts,
    nextAttemptAt: row.next_attempt_at,
    createdAt: row.created_at,
  };
}

export function createDbBuildQueue(
  db: Database,
  userId: string,
  batchRunId: string,
): BuildQueueStore {
  const update = (key: string, values: Partial<typeof buildBatchItems.$inferInsert>) =>
    withTenant(db, userId, async (tx) => {
      await tx
        .update(buildBatchItems)
        .set(values)
        .where(and(eq(buildBatchItems.batchRunId, batchRunId), eq(buildBatchItems.itemKey, key)));
    });
  return {
    enqueue: (keys) =>
      withTenant(db, userId, async (tx) => {
        const list = sql.join(
          keys.map((key) => sql`${key}`),
          sql`, `,
        );
        const result = await tx.execute(
          sql`select enqueue_build_items(${batchRunId}::uuid, ARRAY[${list}]::text[]) as added`,
        );
        return (
          RowsSchema(z.object({ added: z.coerce.number().int() })).parse(result).rows[0]?.added ?? 0
        );
      }),
    claimNext: () =>
      withTenant(db, userId, async (tx) => {
        const result = await tx.execute(
          sql`select item_key, position, status, child_run_id, attempts, next_attempt_at, created_at from claim_next_build_item(${batchRunId}::uuid)`,
        );
        const row = RowsSchema(QueueRowSchema).parse(result).rows[0];
        return row === undefined ? null : entryOf(row);
      }),
    requeue: (key, nextAttemptAt) => update(key, { status: "queued", nextAttemptAt }),
    markStarted: (key, childRunId) => update(key, { status: "started", childRunId }),
    markSettled: (key, status: BuildItemOutcome) => update(key, { status }),
  };
}

export async function listBuildQueue(
  db: Database,
  userId: string,
  batchRunId: string,
): Promise<BuildQueueEntry[]> {
  const rows = await withTenant(db, userId, (tx) =>
    tx
      .select({
        key: buildBatchItems.itemKey,
        position: buildBatchItems.position,
        status: buildBatchItems.status,
        childRunId: buildBatchItems.childRunId,
        attempts: buildBatchItems.attempts,
        nextAttemptAt: buildBatchItems.nextAttemptAt,
        createdAt: buildBatchItems.createdAt,
      })
      .from(buildBatchItems)
      .where(eq(buildBatchItems.batchRunId, batchRunId))
      .orderBy(buildBatchItems.position),
  );
  return rows.map((row) => ({ ...row, status: z.enum(BUILD_QUEUE_STATUSES).parse(row.status) }));
}

export interface BuildSourceRecord {
  sourceKey: string;
  runId: string;
  projectId: string;
  templateId: string;
}

export interface BuildSourceClaim {
  workspaceId: string;
  sourceRunId: string;
  sourceKey: string;
  runId: string;
  projectId: string;
  templateId: string;
}

export type BuildSourceClaimResult =
  { claimed: true } | { claimed: false; existing: BuildSourceRecord };

async function claimIn(tx: TenantTx, claim: BuildSourceClaim): Promise<BuildSourceClaimResult> {
  const inserted = await tx
    .insert(buildSources)
    .values(claim)
    .onConflictDoNothing()
    .returning({ runId: buildSources.runId });
  if (inserted.length > 0) return { claimed: true as const };
  const [existing] = await tx
    .select({
      sourceKey: buildSources.sourceKey,
      runId: buildSources.runId,
      projectId: buildSources.projectId,
      templateId: buildSources.templateId,
    })
    .from(buildSources)
    .where(
      and(
        eq(buildSources.workspaceId, claim.workspaceId),
        eq(buildSources.sourceRunId, claim.sourceRunId),
        eq(buildSources.sourceKey, claim.sourceKey),
      ),
    );
  if (existing === undefined) throw new Error("build source vanished after a conflict");
  return { claimed: false as const, existing };
}

export async function claimBuildSource(
  db: Database,
  userId: string,
  claim: BuildSourceClaim,
): Promise<BuildSourceClaimResult> {
  return withTenant(db, userId, (tx) => claimIn(tx, claim));
}

export interface BuildSourceRow extends BuildSourceClaim {
  createdAt: Date;
}

export type BuildSourceReplaceResult =
  | { claimed: true; previous: BuildSourceRow | null }
  | { claimed: false; existing: BuildSourceRecord };

const SOURCE_ROW = {
  workspaceId: buildSources.workspaceId,
  sourceRunId: buildSources.sourceRunId,
  sourceKey: buildSources.sourceKey,
  runId: buildSources.runId,
  projectId: buildSources.projectId,
  templateId: buildSources.templateId,
  createdAt: buildSources.createdAt,
};

function sameSource(claim: Pick<BuildSourceClaim, "workspaceId" | "sourceRunId" | "sourceKey">) {
  return [
    eq(buildSources.workspaceId, claim.workspaceId),
    eq(buildSources.sourceRunId, claim.sourceRunId),
    eq(buildSources.sourceKey, claim.sourceKey),
  ];
}

export async function replaceBuildSource(
  db: Database,
  userId: string,
  claim: BuildSourceClaim,
  previous: { runId: string; claimedBefore: Date | null },
): Promise<BuildSourceReplaceResult> {
  return withTenant(db, userId, async (tx) => {
    const [removed] = await tx
      .delete(buildSources)
      .where(
        and(
          ...sameSource(claim),
          eq(buildSources.runId, previous.runId),
          ...(previous.claimedBefore === null
            ? []
            : [lte(buildSources.createdAt, previous.claimedBefore)]),
        ),
      )
      .returning(SOURCE_ROW);
    if (removed !== undefined)
      await tx.execute(
        sql`update studio_code_projects p set status = 'archived', updated_at = now()
            where p.id = ${removed.projectId} and p.workspace_id = ${removed.workspaceId}
              and p.status = 'active' and p.active_run_id is null
              and not exists (
                select 1 from studio_code_versions v
                where v.project_id = p.id and v.status in ('verified', 'partial')
              )`,
      );
    const result = await claimIn(tx, claim);
    return result.claimed ? { claimed: true as const, previous: removed ?? null } : result;
  });
}

export async function restoreBuildSource(
  db: Database,
  userId: string,
  claim: Pick<BuildSourceClaim, "workspaceId" | "sourceRunId" | "sourceKey" | "runId">,
  previous: BuildSourceRow,
): Promise<void> {
  await withTenant(db, userId, async (tx) => {
    const removed = await tx
      .delete(buildSources)
      .where(and(...sameSource(claim), eq(buildSources.runId, claim.runId)))
      .returning({ runId: buildSources.runId });
    if (removed.length > 0) await tx.insert(buildSources).values(previous).onConflictDoNothing();
  });
}

export async function releaseBuildSource(
  db: Database,
  userId: string,
  claim: Pick<BuildSourceClaim, "workspaceId" | "sourceRunId" | "sourceKey" | "runId">,
): Promise<void> {
  await withTenant(db, userId, async (tx) => {
    await tx
      .delete(buildSources)
      .where(
        and(
          eq(buildSources.workspaceId, claim.workspaceId),
          eq(buildSources.sourceRunId, claim.sourceRunId),
          eq(buildSources.sourceKey, claim.sourceKey),
          eq(buildSources.runId, claim.runId),
        ),
      );
  });
}

export async function listBuildSources(
  db: Database,
  userId: string,
  sourceRunId: string,
): Promise<BuildSourceRecord[]> {
  return withTenant(db, userId, (tx) =>
    tx
      .select({
        sourceKey: buildSources.sourceKey,
        runId: buildSources.runId,
        projectId: buildSources.projectId,
        templateId: buildSources.templateId,
      })
      .from(buildSources)
      .where(eq(buildSources.sourceRunId, sourceRunId))
      .orderBy(buildSources.createdAt),
  );
}
