import { type SQL, sql } from "drizzle-orm";
import { z } from "zod";

import { type Database } from "./client";
import { MODEL_HEALTH_KINDS } from "./schema/health";

export const MODEL_PROBE_BATCH_MAX = 64;
export const MODEL_HEALTH_DETAIL_MAX = 200;
export const MODEL_HEALTH_READ_LIMIT = 10_000;

type Executor = Pick<Database, "execute">;
type HealthDatabase = Pick<Database, "transaction">;

const timing = z.number().int().nonnegative().nullable();

export const ProbeRowSchema = z.strictObject({
  provider: z.string().min(1).max(64),
  model: z.string().min(1).max(200),
  kind: z.enum(MODEL_HEALTH_KINDS),
  ok: z.boolean(),
  latencyMs: timing,
  firstTokenMs: timing,
  failure: z
    .string()
    .regex(/^[a-z_]{1,40}$/)
    .nullable(),
  detail: z.string().max(MODEL_HEALTH_DETAIL_MAX).nullable(),
  probedAt: z.iso.datetime({ offset: true }),
});
export type ProbeRow = z.infer<typeof ProbeRowSchema>;

const count = z.union([z.number(), z.string(), z.bigint()]).transform((value) => Number(value));
const instant = z.union([z.date(), z.string()]).transform((value) => new Date(value).toISOString());

const StoredRow = z.object({
  provider: z.string(),
  model: z.string(),
  kind: z.enum(MODEL_HEALTH_KINDS),
  ok: z.boolean(),
  latency_ms: count.nullable(),
  first_token_ms: count.nullable(),
  failure: z.string().nullable(),
  detail: z.string().nullable(),
  probed_at: instant,
});

async function rows<T extends z.ZodType>(
  row: T,
  tx: Executor,
  statement: SQL,
): Promise<z.infer<T>[]> {
  const result = await tx.execute(statement);
  return z.object({ rows: z.array(row) }).parse(result).rows;
}

function asApp<T>(db: HealthDatabase, fn: (tx: Executor) => Promise<T>): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`set local role delegate_app`);
    return fn(tx);
  });
}

export async function recordProbes(
  db: HealthDatabase,
  input: readonly ProbeRow[],
): Promise<number> {
  const parsed = z
    .array(ProbeRowSchema)
    .max(MODEL_PROBE_BATCH_MAX, `record at most ${String(MODEL_PROBE_BATCH_MAX)} probe rows a call`)
    .parse(input);
  if (parsed.length === 0) return 0;
  const payload = JSON.stringify(
    parsed.map((row) => ({
      provider: row.provider,
      model: row.model,
      kind: row.kind,
      ok: row.ok,
      latency_ms: row.latencyMs,
      first_token_ms: row.firstTokenMs,
      failure: row.failure,
      detail: row.detail,
      probed_at: row.probedAt,
    })),
  );
  const [stored] = await asApp(db, (tx) =>
    rows(
      z.object({ stored: count }),
      tx,
      sql`select record_model_probes(${payload}::jsonb) as stored`,
    ),
  );
  return stored?.stored ?? 0;
}

export async function healthSince(db: HealthDatabase, since: Date): Promise<ProbeRow[]> {
  const found = await asApp(db, (tx) =>
    rows(
      StoredRow,
      tx,
      sql`select provider, model, kind, ok, latency_ms, first_token_ms, failure, detail, probed_at
          from model_health
          where probed_at >= ${since.toISOString()}::timestamptz
          order by probed_at desc, id desc
          limit ${MODEL_HEALTH_READ_LIMIT}`,
    ),
  );
  return found.map((row) =>
    ProbeRowSchema.parse({
      provider: row.provider,
      model: row.model,
      kind: row.kind,
      ok: row.ok,
      latencyMs: row.latency_ms,
      firstTokenMs: row.first_token_ms,
      failure: row.failure,
      detail: row.detail,
      probedAt: row.probed_at,
    }),
  );
}

export async function claimProbeSlot(db: HealthDatabase, windowSeconds: number): Promise<boolean> {
  const window = z.number().int().min(1).max(86_400).parse(windowSeconds);
  const [claimed] = await asApp(db, (tx) =>
    rows(
      z.object({ claimed: z.boolean() }),
      tx,
      sql`select claim_model_probe_slot(${window}::integer) as claimed`,
    ),
  );
  return claimed?.claimed === true;
}
