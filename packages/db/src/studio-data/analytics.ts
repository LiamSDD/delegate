import { ANALYTICS_LIMITS, type AppAnalytics, type AppAnalyticsSource } from "@delegate/studio";
import { sql, type SQL } from "drizzle-orm";
import { z } from "zod";

import { withTenant, type Database } from "../client";

interface Executor {
  execute(statement: SQL): Promise<unknown>;
}

async function rows<T extends z.ZodType>(
  row: T,
  tx: Executor,
  statement: SQL,
): Promise<z.infer<T>[]> {
  const result = await tx.execute(statement);
  return z.object({ rows: z.array(row) }).parse(result).rows;
}

const count = z.union([z.number(), z.string(), z.bigint()]).transform((value) => Number(value));
const day = z
  .union([z.date(), z.string()])
  .transform((value) =>
    typeof value === "string" ? value.slice(0, 10) : value.toISOString().slice(0, 10),
  );

export interface AppViewInput {
  projectId: string;
  source: AppAnalyticsSource;
  origin: string | null;
  path: string;
  address: string;
  agent: string;
  error: string | null;
}

export async function recordAppView(db: Database, input: AppViewInput): Promise<boolean> {
  if (!z.uuid().safeParse(input.projectId).success) return false;
  const [row] = await db.transaction(async (tx) => {
    await tx.execute(sql`set local role delegate_app`);
    return rows(
      z.object({ recorded: z.boolean().nullable() }),
      tx,
      sql`select record_studio_app_view(${input.projectId}::uuid, ${input.source}, ${input.origin},
            ${input.path}, ${input.address}, ${input.agent.slice(0, 300)},
            ${input.error === null ? null : input.error.slice(0, ANALYTICS_LIMITS.errorChars)}) as recorded`,
    );
  });
  return row?.recorded === true;
}

function lastDays(today: Date, days: number): string[] {
  const out: string[] = [];
  for (let offset = days - 1; offset >= 0; offset -= 1)
    out.push(new Date(today.getTime() - offset * 86_400_000).toISOString().slice(0, 10));
  return out;
}

export async function readAppAnalytics(
  db: Database,
  tenant: { userId: string },
  projectId: string,
  now: Date = new Date(),
): Promise<AppAnalytics | null> {
  if (!z.uuid().safeParse(projectId).success) return null;
  return withTenant(db, tenant.userId, async (tx) => {
    const [project] = await rows(
      z.object({ id: z.uuid() }),
      tx,
      sql`select id from studio_projects where id = ${projectId}
          union all select id from studio_code_projects where id = ${projectId}`,
    );
    if (project === undefined) return null;
    const days = lastDays(now, ANALYTICS_LIMITS.days);
    const since = days[0] ?? now.toISOString().slice(0, 10);
    const [settings] = await rows(
      z.object({ id: z.uuid(), analytics_enabled: z.boolean() }),
      tx,
      sql`select id, analytics_enabled from studio_project_settings
          where kit_project_id = ${projectId} or code_project_id = ${projectId}`,
    );
    const links = await rows(
      z.object({ day, views: count }),
      tx,
      sql`select day, views from studio_page_views where project_id = ${projectId} and day >= ${since}::date`,
    );
    const settingsId = settings?.id ?? null;
    const traffic =
      settingsId === null
        ? []
        : await rows(
            z.object({ day, views: count, errors: count }),
            tx,
            sql`select day, sum(views) as views, sum(errors) as errors from studio_app_traffic
                where settings_id = ${settingsId} and day >= ${since}::date group by day`,
          );
    const visitors =
      settingsId === null
        ? []
        : await rows(
            z.object({ day, visitors: count }),
            tx,
            sql`select day, count(*) as visitors from studio_app_visitors
                where settings_id = ${settingsId} and day >= ${since}::date group by day`,
          );
    const pages =
      settingsId === null
        ? []
        : await rows(
            z.object({ path: z.string(), views: count }),
            tx,
            sql`select path, sum(views) as views from studio_app_traffic
                where settings_id = ${settingsId} and day >= ${since}::date and views > 0
                group by path order by sum(views) desc, path limit 10`,
          );
    const sources =
      settingsId === null
        ? []
        : await rows(
            z.object({ source: z.enum(["hosted", "embed", "deploy"]), views: count }),
            tx,
            sql`select source, sum(views) as views from studio_app_traffic
                where settings_id = ${settingsId} and day >= ${since}::date
                group by source order by sum(views) desc`,
          );
    const errors =
      settingsId === null
        ? []
        : await rows(
            z.object({ message: z.string(), count, last_day: day }),
            tx,
            sql`select message, sum(count) as count, max(day) as last_day from studio_app_errors
                where settings_id = ${settingsId} and day >= ${since}::date
                group by message order by sum(count) desc, message limit 10`,
          );
    const byDay = <T extends { day: string }>(list: readonly T[]) =>
      new Map(list.map((entry) => [entry.day, entry]));
    const trafficDay = byDay(traffic);
    const visitorDay = byDay(visitors);
    const linkDay = byDay(links);
    const linkViews = links.reduce((total, entry) => total + entry.views, 0);
    return {
      enabled: settings?.analytics_enabled === true,
      days: days.map((date) => ({
        day: date,
        views: trafficDay.get(date)?.views ?? 0,
        visitors: visitorDay.get(date)?.visitors ?? 0,
        errors: trafficDay.get(date)?.errors ?? 0,
        linkViews: linkDay.get(date)?.views ?? 0,
      })),
      pages: pages.map((page) => ({ path: page.path, views: page.views })),
      sources: [
        ...sources.map((entry) => ({ source: entry.source, views: entry.views })),
        ...(linkViews > 0 ? [{ source: "link" as const, views: linkViews }] : []),
      ],
      errors: errors.map((entry) => ({
        message: entry.message,
        count: entry.count,
        lastDay: entry.last_day,
      })),
    };
  });
}
