import {
  type BuildItemOutcome,
  type BuildQueueEntry,
  type BuildQueueStore,
} from "@delegate/runtime";
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";

import { withTenant, type Database } from "./client";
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

export async function claimBuildSource(
  db: Database,
  userId: string,
  claim: BuildSourceClaim,
): Promise<{ claimed: true } | { claimed: false; existing: BuildSourceRecord }> {
  return withTenant(db, userId, async (tx) => {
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
