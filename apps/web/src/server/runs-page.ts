import { runs, withTenant } from "@delegate/db";
import type { RunStatus } from "@delegate/runtime";
import { and, desc, eq, type SQL, sql } from "drizzle-orm";
import { z } from "zod";

import { classifyOutcome, type OutcomeKind } from "@/lib/runs/run-view";
import { AGENT_MISSION_IDS, type RunName, runName, STUDIO_MISSION_IDS } from "@/lib/runs/target";

import type { AppDatabase } from "./db";
import { loadRunNames } from "./run-names";
import type { Execution } from "./runs";
import type { GuestSession } from "./session";

export const RUN_PAGE_SIZE = 25;

export const RUN_STATUS_FILTERS = ["active", "completed", "failed", "stopped"] as const;
export const RUN_KIND_FILTERS = ["studio", "agent", "mission"] as const;
export const RUN_SINCE_FILTERS = ["24h", "7d", "30d"] as const;

const SINCE_MS: Record<(typeof RUN_SINCE_FILTERS)[number], number> = {
  "24h": 86_400_000,
  "7d": 7 * 86_400_000,
  "30d": 30 * 86_400_000,
};

const CursorSchema = z
  .string()
  .max(120)
  .transform((value, ctx) => {
    const [at, id] = value.split("_");
    const parsed = z.object({ at: z.iso.datetime({ offset: true }), id: z.uuid() }).safeParse({
      at,
      id,
    });
    if (!parsed.success) {
      ctx.addIssue({ code: "custom", message: "Not a run cursor" });
      return z.NEVER;
    }
    return parsed.data;
  });

export const RunPageQuerySchema = z.object({
  q: z.string().trim().max(120).optional().catch(undefined),
  status: z.enum(RUN_STATUS_FILTERS).optional().catch(undefined),
  kind: z.enum(RUN_KIND_FILTERS).optional().catch(undefined),
  since: z.enum(RUN_SINCE_FILTERS).optional().catch(undefined),
  before: CursorSchema.optional().catch(undefined),
});
export type RunPageQuery = z.infer<typeof RunPageQuerySchema>;

export function parseRunPageQuery(
  raw: Record<string, string | string[] | undefined>,
): RunPageQuery {
  const first = (value: string | string[] | undefined) =>
    Array.isArray(value) ? value[0] : value === "" ? undefined : value;
  return RunPageQuerySchema.parse({
    q: first(raw.q),
    status: first(raw.status),
    kind: first(raw.kind),
    since: first(raw.since),
    before: first(raw.before),
  });
}

export interface RunPageItem {
  id: string;
  mission: string;
  name: RunName;
  execution: Execution;
  status: RunStatus;
  outcome: OutcomeKind | null;
  createdAt: Date;
  finishedAt: Date | null;
}

export interface RunPage {
  items: RunPageItem[];
  nextCursor: string | null;
}

const inputRecord = z.record(z.string(), z.unknown());

function missionList(ids: ReadonlySet<string>): SQL {
  return sql.join(
    [...ids].map((id) => sql`${id}`),
    sql`, `,
  );
}

function likePattern(text: string): string {
  return `%${text.replace(/[\\%_]/g, (char) => `\\${char}`)}%`;
}

const OUTER_RUN_ID = sql.raw(`"runs"."id"`);
const OUTER_RUN_INPUT = sql.raw(`"runs"."input"`);

const SEARCHED_INPUT_FIELDS = ["url", "repoUrl", "goal", "message", "request", "brief"] as const;

function searchCondition(text: string): SQL {
  const pattern = likePattern(text);
  const fields = SEARCHED_INPUT_FIELDS.map(
    (field) => sql`coalesce(${runs.input}->>${field}, '') ilike ${pattern}`,
  );
  return sql`(${sql.join(
    [
      ...fields,
      sql`${runs.id}::text ilike ${`${text.replace(/[\\%_]/g, "")}%`}`,
      sql`exists (select 1 from studio_projects p
                  where p.id::text = ${OUTER_RUN_INPUT}->>'projectId' and p.name ilike ${pattern})`,
      sql`exists (select 1 from studio_code_projects p
                  where p.id::text = ${OUTER_RUN_INPUT}->>'projectId' and p.name ilike ${pattern})`,
      sql`exists (select 1 from custom_agents a
                  where a.id::text = ${OUTER_RUN_INPUT}->>'agentId' and a.spec->>'name' ilike ${pattern})`,
    ],
    sql` or `,
  )})`;
}

const FAILURE_CODE = sql<string | null>`(select e.payload->'error'->>'code' from run_events e
  where e.run_id = ${OUTER_RUN_ID} and e.type = 'run.failed' order by e.seq desc limit 1)`;

function conditions(session: GuestSession, query: RunPageQuery, now: Date): SQL[] {
  const where: SQL[] = [eq(runs.workspaceId, session.workspaceId)];
  if (query.status === "active") where.push(sql`${runs.status} not in ('completed', 'failed')`);
  if (query.status === "completed") where.push(eq(runs.status, "completed"));
  if (query.status === "failed")
    where.push(sql`${runs.status} = 'failed' and coalesce(${FAILURE_CODE}, '') <> 'cancelled'`);
  if (query.status === "stopped")
    where.push(sql`${runs.status} = 'failed' and ${FAILURE_CODE} = 'cancelled'`);
  const named = new Set([...STUDIO_MISSION_IDS, ...AGENT_MISSION_IDS]);
  if (query.kind === "studio")
    where.push(sql`${runs.mission} in (${missionList(STUDIO_MISSION_IDS)})`);
  if (query.kind === "agent")
    where.push(
      sql`(${runs.mission} in (${missionList(AGENT_MISSION_IDS)}) or ${runs.mission} = 'build-agent')`,
    );
  if (query.kind === "mission")
    where.push(
      sql`${runs.mission} not in (${missionList(named)}) and ${runs.mission} <> 'build-agent'`,
    );
  if (query.since !== undefined)
    where.push(
      sql`${runs.createdAt} >= ${new Date(now.getTime() - SINCE_MS[query.since]).toISOString()}::timestamptz`,
    );
  if (query.q !== undefined && query.q !== "") where.push(searchCondition(query.q));
  if (query.before !== undefined)
    where.push(
      sql`(${runs.createdAt}, ${runs.id}) < (${query.before.at}::timestamptz, ${query.before.id}::uuid)`,
    );
  return where;
}

export function runCursor(item: { createdAt: Date; id: string }): string {
  return `${item.createdAt.toISOString()}_${item.id}`;
}

export async function listRunPage(
  app: AppDatabase,
  session: GuestSession,
  query: RunPageQuery,
  options: { now?: Date; pageSize?: number } = {},
): Promise<RunPage> {
  const pageSize = options.pageSize ?? RUN_PAGE_SIZE;
  const now = options.now ?? new Date();
  return withTenant(app.db, session.userId, async (tx) => {
    const rows = await tx
      .select({
        id: runs.id,
        mission: runs.mission,
        input: runs.input,
        status: runs.status,
        createdAt: runs.createdAt,
        finishedAt: runs.finishedAt,
        failureCode: FAILURE_CODE,
      })
      .from(runs)
      .where(and(...conditions(session, query, now)))
      .orderBy(desc(runs.createdAt), desc(runs.id))
      .limit(pageSize + 1);
    const page = rows.slice(0, pageSize);
    const lookup = await loadRunNames(
      tx,
      session.workspaceId,
      page.map((row) => row.input),
    );
    const items = page.map((row): RunPageItem => {
      const input = inputRecord.safeParse(row.input);
      const data = input.success ? input.data : {};
      return {
        id: row.id,
        mission: row.mission,
        name: runName(row.mission, data, lookup),
        execution: data.execution === "simulated" ? "simulated" : "live",
        status: row.status,
        outcome:
          row.status === "failed"
            ? classifyOutcome({ code: row.failureCode ?? "", message: "" }).kind
            : null,
        createdAt: row.createdAt,
        finishedAt: row.finishedAt,
      };
    });
    const last = page.at(-1);
    return {
      items,
      nextCursor: rows.length > pageSize && last !== undefined ? runCursor(last) : null,
    };
  });
}
