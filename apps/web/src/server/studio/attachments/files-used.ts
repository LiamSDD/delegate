import { runEvents, withTenant } from "@delegate/db";
import {
  StudioAttachmentsReadPayloadSchema,
  type RunFilesUsed,
  type Version,
} from "@delegate/studio";
import { and, eq, inArray } from "drizzle-orm";

import type { AppDatabase } from "../../db";
import type { GuestSession } from "../../session";

export async function filesUsedByRun(
  app: AppDatabase,
  session: GuestSession,
  versions: readonly Pick<Version, "runId">[],
): Promise<RunFilesUsed[]> {
  const runIds = [...new Set(versions.map((version) => version.runId))];
  if (runIds.length === 0) return [];
  const rows = await withTenant(app.db, session.userId, (tx) =>
    tx
      .select({ runId: runEvents.runId, payload: runEvents.payload })
      .from(runEvents)
      .where(
        and(
          eq(runEvents.workspaceId, session.workspaceId),
          eq(runEvents.type, "studio.attachments.read"),
          inArray(runEvents.runId, runIds),
        ),
      ),
  );
  const found = new Map<string, RunFilesUsed>();
  for (const row of rows) {
    if (found.has(row.runId)) continue;
    const parsed = StudioAttachmentsReadPayloadSchema.safeParse(row.payload);
    if (parsed.success) found.set(row.runId, { runId: row.runId, files: parsed.data.files });
  }
  return runIds.flatMap((runId) => {
    const entry = found.get(runId);
    return entry === undefined ? [] : [entry];
  });
}
