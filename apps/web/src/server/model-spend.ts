import { recordModelSpendSql, withTenant } from "@delegate/db";
import { z } from "zod";

import { type AppDatabase } from "./db";

export interface SpendSettlement {
  workspaceId: string;
  userId: string;
  runId: string;
  microUsd: number;
  tokens: number;
  at: Date;
}

const monthOf = (at: Date): string =>
  `${String(at.getUTCFullYear())}-${String(at.getUTCMonth() + 1).padStart(2, "0")}-01`;

export async function settleRunSpend(
  deps: { app: AppDatabase },
  settlement: SpendSettlement,
): Promise<number> {
  const microUsd = Math.max(0, Math.round(settlement.microUsd));
  const tokens = Math.max(0, Math.round(settlement.tokens));
  const rows = await withTenant(deps.app.db, settlement.userId, (tx) =>
    tx.execute(
      recordModelSpendSql(
        settlement.workspaceId,
        monthOf(settlement.at),
        microUsd,
        tokens,
        settlement.runId,
      ),
    ),
  );
  const parsed = z.object({ rows: z.array(z.object({ total: z.coerce.number() })) }).parse(rows);
  return parsed.rows[0]?.total ?? 0;
}
