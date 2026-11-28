import { listBuildQueue } from "@delegate/db";
import { buildBatchDue } from "@delegate/runtime";

import type { AppDatabase } from "./db";
import { getRunRecord, isTerminalEventType } from "./runs";

export async function isBuildBatchDue(
  app: AppDatabase,
  userId: string,
  batchRunId: string,
  now: Date,
): Promise<boolean> {
  const entries = await listBuildQueue(app.db, userId, batchRunId);
  const settled = new Set<string>();
  for (const entry of entries) {
    if (entry.status !== "started" || entry.childRunId === null) continue;
    const child = await getRunRecord(app, userId, entry.childRunId);
    if (
      child === null ||
      (child.lastEventType !== null && isTerminalEventType(child.lastEventType))
    )
      settled.add(entry.childRunId);
  }
  return buildBatchDue(entries, now, settled);
}
