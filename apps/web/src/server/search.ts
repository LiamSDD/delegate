import { withTenant } from "@delegate/db";
import { studioPath } from "@delegate/studio";
import { sql } from "drizzle-orm";
import { z } from "zod";

import { isStudioEnabled } from "@/flags";
import { missionLabel } from "@/lib/m2-contract";
import {
  rankMatches,
  searchTerms,
  WORKSPACE_SEARCH_MAX_QUERY,
  WORKSPACE_SEARCH_PER_KIND,
  type WorkspaceSearchReply,
  type WorkspaceSearchResult,
} from "@/lib/workspace-search";

import { type ApiDeps, apiError, readCookie } from "./api";
import { listAgents } from "./agents/api";
import { isAgentBuilderOn, isAgentStudioOn } from "./agents/builder";
import { listAssistants } from "./assistants";
import type { AppDatabase } from "./db";
import { isFlowsPageOn } from "./flows/pages";
import { listWorkflows } from "./flows/workflows";
import { loggableError } from "./log-error";
import { listRuns } from "./runs";
import { type GuestSession, readGuest, SESSION_COOKIE } from "./session";

type Env = Record<string, string | undefined>;

const RUN_SCAN_LIMIT = 200;
const PROJECT_SCAN_LIMIT = 200;
const NO_STORE = { "Cache-Control": "no-store", "X-Robots-Tag": "noindex, nofollow" };

const projectRow = z.object({
  id: z.uuid(),
  name: z.string(),
  kind: z.enum(["site", "app"]),
});

const dateFormat = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeZone: "UTC" });

async function projects(
  app: AppDatabase,
  session: GuestSession,
): Promise<z.infer<typeof projectRow>[]> {
  const result = await withTenant(app.db, session.userId, (tx) =>
    tx.execute(sql`
      select id, name, kind from (
        select id, name, 'site' as kind, updated_at from studio_projects
        where workspace_id = ${session.workspaceId} and status = 'active'
        union all
        select id, name, 'app' as kind, updated_at from studio_code_projects
        where workspace_id = ${session.workspaceId} and status = 'active'
      ) as listed
      order by updated_at desc
      limit ${PROJECT_SCAN_LIMIT}
    `),
  );
  return z.object({ rows: z.array(projectRow) }).parse(result).rows;
}

async function settle<T>(label: string, work: () => Promise<T[]>): Promise<T[]> {
  try {
    return await work();
  } catch (error: unknown) {
    console.error(`workspace search: ${label} failed`, loggableError(error));
    return [];
  }
}

export async function workspaceSearch(
  app: AppDatabase,
  session: GuestSession,
  query: string,
  env: Env = process.env,
): Promise<WorkspaceSearchResult[]> {
  const terms = searchTerms(query);
  const limit = terms.length === 0 ? 3 : WORKSPACE_SEARCH_PER_KIND;
  const [projectHits, runHits, agentHits, workflowHits] = await Promise.all([
    isStudioEnabled(env)
      ? settle("projects", async () =>
          rankMatches(
            await projects(app, session),
            terms,
            (project) => ({ title: project.name }),
            limit,
          ).map((project): WorkspaceSearchResult => ({
            kind: "project",
            id: project.id,
            title: project.name,
            detail: project.kind === "app" ? "App project" : "Site project",
            href: studioPath(project.id),
          })),
        )
      : Promise.resolve([]),
    settle("runs", async () =>
      rankMatches(
        await listRuns(app, session, RUN_SCAN_LIMIT),
        terms,
        (run) => ({
          title: run.target ?? missionLabel(run.mission),
          detail: `${missionLabel(run.mission)} ${run.status} ${run.id}`,
        }),
        limit,
      ).map((run): WorkspaceSearchResult => ({
        kind: "run",
        id: run.id,
        title: run.target ?? missionLabel(run.mission),
        detail: `${missionLabel(run.mission)} · ${run.status} · ${dateFormat.format(run.createdAt)}`,
        href: `/runs/${run.id}`,
      })),
    ),
    settle("agents", async () => {
      const [assistants, saved] = await Promise.all([
        listAssistants(app, session),
        isAgentBuilderOn(env) ? listAgents(app, session) : Promise.resolve([]),
      ]);
      const savedPath = (id: string) =>
        isAgentStudioOn(env) ? `/studio/agents/${id}` : `/agents/${id}`;
      const all: WorkspaceSearchResult[] = [
        ...saved.map((agent) => ({
          kind: "agent" as const,
          id: agent.id,
          title: agent.spec.name,
          detail: "Agent",
          href: savedPath(agent.id),
        })),
        ...assistants.map((assistant) => ({
          kind: "agent" as const,
          id: assistant.id,
          title: assistant.name,
          detail: `Assistant for ${assistant.url}`,
          href: `/agents/${assistant.id}`,
        })),
      ];
      return rankMatches(all, terms, (entry) => entry, limit);
    }),
    isFlowsPageOn("workflows", env)
      ? settle("workflows", async () =>
          rankMatches(
            await listWorkflows(app, session),
            terms,
            (flow) => ({ title: flow.name }),
            limit,
          ).map((flow): WorkspaceSearchResult => ({
            kind: "workflow",
            id: flow.id,
            title: flow.name,
            detail: flow.enabled ? "Workflow · on" : "Workflow · off",
            href: `/agents/${flow.agentId}/workflows/${flow.id}`,
          })),
        )
      : Promise.resolve([]),
  ]);
  return [...projectHits, ...runHits, ...agentHits, ...workflowHits];
}

export async function handleWorkspaceSearch(
  request: Request,
  deps: Pick<ApiDeps, "app" | "secret">,
  env: Env = process.env,
): Promise<Response> {
  const query = new URL(request.url).searchParams.get("q") ?? "";
  if (query.length > WORKSPACE_SEARCH_MAX_QUERY)
    return apiError(400, "invalid_request", "Search for at most 120 characters.", {
      headers: NO_STORE,
    });
  const app = await deps.app();
  const session = await readGuest(app, readCookie(request, SESSION_COOKIE), deps.secret());
  const reply: WorkspaceSearchReply = {
    query,
    results: session === null ? [] : await workspaceSearch(app, session, query, env),
  };
  return Response.json(reply, { headers: NO_STORE });
}
