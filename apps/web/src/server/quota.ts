import { type QuotaScope, STUDIO_QUOTAS } from "@delegate/studio";
import { sql } from "drizzle-orm";
import { z } from "zod";

import type { AppDatabase } from "./db";

export interface QuotaOutcome {
  allowed: boolean;
  resetsAt: Date;
}

const quotaRow = z.object({ allowed: z.boolean(), resets_at: z.coerce.date() });

export async function takeGlobalQuota(
  app: AppDatabase,
  scope: QuotaScope,
  subject: string,
): Promise<QuotaOutcome> {
  const rule = STUDIO_QUOTAS[scope];
  const rows = await app.db.transaction(async (tx) => {
    await tx.execute(sql`set local role delegate_app`);
    const result = await tx.execute(
      sql`select allowed, resets_at from take_studio_quota(${scope}, ${subject}, ${rule.windowSeconds}, ${rule.limit}, 1)`,
    );
    return z.object({ rows: z.array(quotaRow) }).parse(result).rows;
  });
  const [row] = rows;
  if (row === undefined) throw new Error("take_studio_quota returned no row");
  return { allowed: row.allowed, resetsAt: row.resets_at };
}

export async function takeQuotasInOrder(
  app: AppDatabase,
  takes: readonly { scope: QuotaScope; subject: string }[],
): Promise<QuotaOutcome> {
  let latest: QuotaOutcome = { allowed: true, resetsAt: new Date(0) };
  for (const take of takes) {
    latest = await takeGlobalQuota(app, take.scope, take.subject);
    if (!latest.allowed) return latest;
  }
  return latest;
}

export function msUntil(resetsAt: Date, now: Date = new Date()): number {
  return Math.max(1_000, resetsAt.getTime() - now.getTime());
}
