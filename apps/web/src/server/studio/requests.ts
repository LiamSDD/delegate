import { runs, withTenant } from "@delegate/db";
import { runRequestOf, StudioInputSchema, type RunRequest } from "@delegate/studio";
import { and, eq, inArray } from "drizzle-orm";

import type { AppDatabase } from "../db";
import type { GuestSession } from "../session";

export async function requestsByRun(
  app: AppDatabase,
  session: GuestSession,
  runIds: readonly string[],
): Promise<RunRequest[]> {
  const wanted = [...new Set(runIds)];
  if (wanted.length === 0) return [];
  const rows = await withTenant(app.db, session.userId, (tx) =>
    tx
      .select({ id: runs.id, input: runs.input })
      .from(runs)
      .where(and(eq(runs.workspaceId, session.workspaceId), inArray(runs.id, wanted))),
  );
  const found = new Map<string, RunRequest>();
  for (const row of rows) {
    const parsed = StudioInputSchema.safeParse(row.input);
    if (parsed.success) found.set(row.id, runRequestOf(row.id, parsed.data));
  }
  return wanted.flatMap((runId) => {
    const request = found.get(runId);
    return request === undefined ? [] : [request];
  });
}
