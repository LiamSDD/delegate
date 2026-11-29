import { customAgents, studioProjects, type TenantTx, withTenant } from "@delegate/db";
import { and, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";

import { type RunName, runName, type RunNameLookup, runNameRefs } from "@/lib/runs/target";

import type { AppDatabase } from "./db";

const NameRow = z.object({ id: z.uuid(), name: z.string().nullable() });
const inputRecord = z.record(z.string(), z.unknown());

function uuids(values: readonly (string | null)[]): string[] {
  return [...new Set(values.filter((value): value is string => z.uuid().safeParse(value).success))];
}

export async function loadRunNames(
  tx: TenantTx,
  workspaceId: string,
  inputs: readonly unknown[],
): Promise<RunNameLookup> {
  const refs = inputs.map((raw) => {
    const input = inputRecord.safeParse(raw);
    return input.success ? runNameRefs(input.data) : { projectId: null, agentId: null };
  });
  const projectIds = uuids(refs.map((ref) => ref.projectId));
  const agentIds = uuids(refs.map((ref) => ref.agentId));
  const projects = new Map<string, string>();
  const agents = new Map<string, string>();
  if (projectIds.length > 0) {
    const sites = await tx
      .select({ id: studioProjects.id, name: studioProjects.name })
      .from(studioProjects)
      .where(
        and(eq(studioProjects.workspaceId, workspaceId), inArray(studioProjects.id, projectIds)),
      );
    for (const row of sites) projects.set(row.id, row.name);
    const code = await tx.execute(
      sql`select id, name from studio_code_projects
          where workspace_id = ${workspaceId}
            and id in (${sql.join(
              projectIds.map((id) => sql`${id}::uuid`),
              sql`, `,
            )})`,
    );
    for (const raw of z.object({ rows: z.array(z.unknown()) }).parse(code).rows) {
      const row = NameRow.safeParse(raw);
      if (row.success && row.data.name !== null) projects.set(row.data.id, row.data.name);
    }
  }
  if (agentIds.length > 0) {
    const rows = await tx
      .select({ id: customAgents.id, name: sql<string | null>`${customAgents.spec}->>'name'` })
      .from(customAgents)
      .where(and(eq(customAgents.workspaceId, workspaceId), inArray(customAgents.id, agentIds)));
    for (const raw of rows) {
      const row = NameRow.safeParse(raw);
      if (row.success && row.data.name !== null) agents.set(row.data.id, row.data.name);
    }
  }
  return { projects, agents };
}

export async function nameRun(
  app: AppDatabase,
  scope: { userId: string; workspaceId: string },
  run: { mission: string; input: Record<string, unknown> },
): Promise<RunName> {
  const lookup = await withTenant(app.db, scope.userId, (tx) =>
    loadRunNames(tx, scope.workspaceId, [run.input]),
  ).catch((error: unknown) => {
    console.error("loading run names failed", error instanceof Error ? error.name : "");
    return undefined;
  });
  return runName(run.mission, run.input, lookup);
}
