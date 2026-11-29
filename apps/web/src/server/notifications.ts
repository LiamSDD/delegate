import { withTenant } from "@delegate/db";
import { studioPath } from "@delegate/studio";
import { sql } from "drizzle-orm";
import { z } from "zod";

import { missionLabel } from "@/lib/m2-contract";
import type { AppNotification, NotificationsReply } from "@/lib/notifications";
import { runTarget } from "@/lib/runs/target";

import { type ApiDeps, readCookie } from "./api";
import { listPendingApprovals } from "./control/inbox";
import type { AppDatabase } from "./db";
import { type GuestSession, readGuest, SESSION_COOKIE } from "./session";

export const NOTIFICATIONS_WINDOW_MS = 7 * 86_400_000;
export const NOTIFICATIONS_LIMIT = 40;
const NO_STORE = { "Cache-Control": "no-store", "X-Robots-Tag": "noindex, nofollow" };
const QUIET_FAILURES = new Set(["cancelled", "cancelled_by_parent"]);
const DETAIL_MAX = 160;

const eventRow = z.object({
  run_id: z.uuid(),
  seq: z.coerce.number().int().nonnegative(),
  type: z.string(),
  payload: z.unknown(),
  created_at: z.coerce.date(),
  mission: z.string(),
  input: z.unknown(),
});

const committedPayload = z.object({
  projectId: z.uuid(),
  number: z.number().int().nonnegative(),
});

const failedPayload = z.object({
  error: z.object({ code: z.string(), message: z.string() }),
});

const inputRecord = z.record(z.string(), z.unknown());

const projectRow = z.object({ id: z.uuid(), name: z.string() });

function clip(text: string): string {
  return text.length > DETAIL_MAX ? `${text.slice(0, DETAIL_MAX - 1)}…` : text;
}

function targetOf(input: unknown): string | null {
  const parsed = inputRecord.safeParse(input);
  return parsed.success ? runTarget(parsed.data) : null;
}

const APPROVAL_TITLES = {
  plan: "Plan waiting for your approval",
  ship: "Change waiting for your approval",
  tool: "Tool call waiting for your approval",
} as const;

export async function workspaceNotifications(
  app: AppDatabase,
  session: GuestSession,
  now = new Date(),
): Promise<AppNotification[]> {
  const since = new Date(now.getTime() - NOTIFICATIONS_WINDOW_MS).toISOString();
  const [pending, loaded] = await Promise.all([
    listPendingApprovals(app, session, now),
    withTenant(app.db, session.userId, async (tx) => {
      const events = z.object({ rows: z.array(eventRow) }).parse(
        await tx.execute(sql`
          select e.run_id, e.seq, e.type, e.payload, e.created_at, r.mission, r.input
          from run_events e
          join runs r on r.id = e.run_id and r.workspace_id = e.workspace_id
          where e.workspace_id = ${session.workspaceId}
            and e.type in ('studio.version.committed', 'studio.code.version.committed', 'run.failed')
            and e.created_at >= ${since}::timestamptz
          order by e.created_at desc
          limit ${NOTIFICATIONS_LIMIT}
        `),
      ).rows;
      const projects = z.object({ rows: z.array(projectRow) }).parse(
        await tx.execute(sql`
          select id, name from studio_projects where workspace_id = ${session.workspaceId}
          union all
          select id, name from studio_code_projects where workspace_id = ${session.workspaceId}
        `),
      ).rows;
      return { events, projects };
    }),
  ]);

  const names = new Map(loaded.projects.map((project) => [project.id, project.name]));
  const items: AppNotification[] = [];

  for (const item of pending.items) {
    if (item.expired) continue;
    const target = item.target ?? missionLabel(item.mission);
    items.push({
      id: `approval:${item.approvalRowId}`,
      kind: "approval",
      title: APPROVAL_TITLES[item.kind],
      detail: clip(`${missionLabel(item.mission)} · ${target}`),
      href: `/runs/${item.runId}`,
      at: new Date(item.requestedAt).toISOString(),
    });
  }

  for (const event of loaded.events) {
    const at = event.created_at.toISOString();
    if (event.type === "run.failed") {
      const failed = failedPayload.safeParse(event.payload);
      if (!failed.success || QUIET_FAILURES.has(failed.data.error.code)) continue;
      const target = targetOf(event.input);
      items.push({
        id: `failure:${event.run_id}`,
        kind: "failure",
        title: `${missionLabel(event.mission)} failed`,
        detail: clip(
          target === null ? failed.data.error.message : `${target} · ${failed.data.error.message}`,
        ),
        href: `/runs/${event.run_id}`,
        at,
      });
      continue;
    }
    const committed = committedPayload.safeParse(event.payload);
    if (!committed.success) continue;
    const name = names.get(committed.data.projectId) ?? "A deleted project";
    items.push({
      id: `build:${event.run_id}:${String(event.seq)}`,
      kind: "build",
      title: `Built v${String(committed.data.number)} of ${name}`,
      detail: event.type === "studio.code.version.committed" ? "App project" : "Site project",
      href: studioPath(committed.data.projectId),
      at,
    });
  }

  return items.sort((a, b) => Date.parse(b.at) - Date.parse(a.at)).slice(0, NOTIFICATIONS_LIMIT);
}

export async function handleNotifications(
  request: Request,
  deps: Pick<ApiDeps, "app" | "secret">,
): Promise<Response> {
  const now = new Date();
  const app = await deps.app();
  const session = await readGuest(app, readCookie(request, SESSION_COOKIE), deps.secret());
  const reply: NotificationsReply = {
    now: now.toISOString(),
    items: session === null ? [] : await workspaceNotifications(app, session, now),
  };
  return Response.json(reply, { headers: NO_STORE });
}
