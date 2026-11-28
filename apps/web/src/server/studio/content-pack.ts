import { childArtifacts, contentPackFromArtifacts } from "@delegate/runtime";
import { type ContentPack } from "@delegate/studio";

import type { AppDatabase } from "../db";
import { getRunRecord, readAllEvents } from "../runs";
import type { GuestSession } from "../session";

export const CONTENT_PACK_COPY = {
  notFound:
    "That run is not in this workspace, so Studio cannot use its facts. Build from your own words instead.",
  unfinished:
    "That run has not finished, so it has no checked facts yet. Wait for it to complete, then build from it.",
} as const;

export type ContentPackResult =
  { ok: true; pack: ContentPack | null } | { ok: false; message: string };

export async function contentPackFromRun(
  app: AppDatabase,
  session: GuestSession,
  runId: string,
): Promise<ContentPackResult> {
  const record = await getRunRecord(app, session.userId, runId);
  if (record?.workspaceId !== session.workspaceId)
    return { ok: false, message: CONTENT_PACK_COPY.notFound };
  if (record.status !== "completed") return { ok: false, message: CONTENT_PACK_COPY.unfinished };
  const events = await readAllEvents(app, session.userId, record.id);
  return {
    ok: true,
    pack: contentPackFromArtifacts(record.id, [...childArtifacts(events).values()]),
  };
}
