import { runEvents, withTenant } from "@delegate/db";
import {
  rebuildRunSpec,
  runBaseRef,
  StudioInputSchema,
  type ProjectSpec,
  type StudioStore,
} from "@delegate/studio";
import { and, asc, eq } from "drizzle-orm";
import { z } from "zod";

import type { AppDatabase } from "../db";
import { getRunRecord, missionInputOf } from "../runs";

export interface RunDraft {
  spec: ProjectSpec;
  units: number;
  baseVersionId: string;
}

const isUuid = (value: string) => z.uuid().safeParse(value).success;

export async function runDraftSpec(
  app: AppDatabase,
  session: { userId: string; workspaceId: string },
  store: StudioStore,
  projectId: string,
  runId: string,
): Promise<RunDraft | null> {
  if (!isUuid(projectId) || !isUuid(runId)) return null;
  const record = await getRunRecord(app, session.userId, runId);
  if (record?.workspaceId !== session.workspaceId || record.mission !== "studio") return null;
  const input = StudioInputSchema.safeParse(missionInputOf(record.input));
  if (!input.success || input.data.mode === "branch" || input.data.projectId !== projectId)
    return null;
  const ref = runBaseRef(input.data);
  const base = await store.getVersion(ref.projectId, ref.versionId);
  if (base === null) return null;
  const events = await withTenant(app.db, session.userId, (tx) =>
    tx
      .select({ type: runEvents.type, payload: runEvents.payload })
      .from(runEvents)
      .where(and(eq(runEvents.runId, runId), eq(runEvents.type, "studio.unit.settled")))
      .orderBy(asc(runEvents.seq)),
  );
  const rebuilt = rebuildRunSpec(input.data, events, base.spec);
  return { spec: rebuilt.spec, units: rebuilt.units, baseVersionId: base.id };
}
