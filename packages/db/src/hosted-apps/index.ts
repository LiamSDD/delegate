import {
  HostedAppSchema,
  HostedDeploySchema,
  type HostedApp,
  type HostedDeploy,
  type HostedDeployStatus,
  type HostedDeployTrigger,
  type HostingTier,
  type ReportReason,
} from "@delegate/studio";
import { sql, type SQL } from "drizzle-orm";
import { z } from "zod";

import { withTenant, type Database } from "../client";

export interface HostedTenant {
  userId: string;
  workspaceId: string;
}

interface Executor {
  execute(statement: SQL): Promise<unknown>;
}

async function rows<T extends z.ZodType>(
  row: T,
  query: Executor,
  statement: SQL,
): Promise<z.infer<T>[]> {
  const result = await query.execute(statement);
  return z.object({ rows: z.array(row) }).parse(result).rows;
}

const Timestamp = z
  .union([z.date(), z.string()])
  .transform((value) => new Date(value).toISOString());
const MaybeTimestamp = Timestamp.nullable();

const AppRow = z
  .object({
    id: z.string(),
    project_id: z.string(),
    tier: z.enum(["kit", "code"]),
    name: z.string(),
    status: z.string(),
    url: z.string().nullable(),
    version_id: z.string().nullable(),
    version_number: z.coerce.number().nullable(),
    last_error: z.string().nullable(),
    claim_issued_at: MaybeTimestamp,
    claimed_at: MaybeTimestamp,
    suspended_at: MaybeTimestamp,
    created_at: Timestamp,
    last_deploy_at: MaybeTimestamp,
    vercel_project_id: z.string().nullable(),
    deployment_id: z.string().nullable(),
  })
  .transform((row) => ({
    app: HostedAppSchema.parse({
      id: row.id,
      projectId: row.project_id,
      tier: row.tier,
      name: row.name,
      status: row.status,
      url: row.url,
      versionId: row.version_id,
      versionNumber: row.version_number,
      lastError: row.last_error,
      claimIssuedAt: row.claim_issued_at,
      claimedAt: row.claimed_at,
      suspendedAt: row.suspended_at,
      createdAt: row.created_at,
      lastDeployAt: row.last_deploy_at,
    }),
    vercelProjectId: row.vercel_project_id,
    deploymentId: row.deployment_id,
  }));
export type HostedAppRecord = z.infer<typeof AppRow>;

const DeployRow = z
  .object({
    id: z.string(),
    version_id: z.string(),
    version_number: z.coerce.number(),
    trigger: z.string(),
    status: z.string(),
    deployment_id: z.string().nullable(),
    url: z.string().nullable(),
    error: z.string().nullable(),
    created_at: Timestamp,
    updated_at: Timestamp,
  })
  .transform((row) =>
    HostedDeploySchema.parse({
      id: row.id,
      versionId: row.version_id,
      versionNumber: row.version_number,
      trigger: row.trigger,
      status: row.status,
      deploymentId: row.deployment_id,
      url: row.url,
      error: row.error,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    }),
  );

const APP_COLUMNS = sql.raw(
  "id, project_id, tier, name, status, url, version_id, version_number, last_error, claim_issued_at, claimed_at, suspended_at, created_at, last_deploy_at, vercel_project_id, deployment_id",
);

export type HostedStoreErrorCode =
  "limit" | "suspended" | "exists" | "name_taken" | "address" | "not_found";

export class HostedStoreError extends Error {
  override readonly name = "HostedStoreError";
  constructor(
    readonly code: HostedStoreErrorCode,
    message: string,
  ) {
    super(message);
  }
}

function pgFields(error: unknown): { code: string | null; message: string; constraint: string } {
  let current: unknown = error;
  for (let depth = 0; depth < 4 && current !== null && typeof current === "object"; depth += 1) {
    const record = current as { code?: unknown; message?: unknown; constraint?: unknown };
    if (typeof record.code === "string" && /^[0-9A-Z]{5}$/.test(record.code))
      return {
        code: record.code,
        message: typeof record.message === "string" ? record.message : "",
        constraint: typeof record.constraint === "string" ? record.constraint : "",
      };
    current = (current as { cause?: unknown }).cause;
  }
  return { code: null, message: error instanceof Error ? error.message : "", constraint: "" };
}

function mapError(error: unknown): never {
  const { code, message, constraint } = pgFields(error);
  if (code === "23514" && message.startsWith("hosted app limit reached"))
    throw new HostedStoreError("limit", message);
  if (code === "23505" && (constraint === "hosted_apps_name_unique" || /name/.test(constraint)))
    throw new HostedStoreError("name_taken", message);
  if (code === "23505") throw new HostedStoreError("exists", message);
  if (code === "42501" && /suspended/.test(message))
    throw new HostedStoreError("suspended", message);
  if (code === "22023") throw new HostedStoreError("address", message);
  if (code === "42501") throw new HostedStoreError("not_found", message);
  if (code === "23514" && /suspended or claimed/.test(message))
    throw new HostedStoreError("suspended", message);
  throw error;
}

export interface HostedDeployPatch {
  status?: HostedDeployStatus;
  deploymentId?: string | null;
  url?: string | null;
  error?: string | null;
}

export interface HostedAppPatch {
  name?: string;
  status?: "deploying" | "live" | "failed";
  vercelProjectId?: string;
  url?: string | null;
  versionId?: string;
  versionNumber?: number;
  deploymentId?: string | null;
  lastError?: string | null;
  deployed?: boolean;
}

export function createDbHostedAppStore(db: Database, tenant: HostedTenant) {
  const run = <T>(fn: (tx: Executor) => Promise<T>) => withTenant(db, tenant.userId, fn);

  async function byId(appId: string): Promise<HostedAppRecord | null> {
    if (!z.uuid().safeParse(appId).success) return null;
    const [row] = await run((tx) =>
      rows(AppRow, tx, sql`select ${APP_COLUMNS} from hosted_apps where id = ${appId}::uuid`),
    );
    return row ?? null;
  }

  return {
    byId,
    async byProject(projectId: string): Promise<HostedAppRecord | null> {
      if (!z.uuid().safeParse(projectId).success) return null;
      const [row] = await run((tx) =>
        rows(
          AppRow,
          tx,
          sql`select ${APP_COLUMNS} from hosted_apps
              where project_id = ${projectId}::uuid and workspace_id = ${tenant.workspaceId}::uuid`,
        ),
      );
      return row ?? null;
    },
    listWorkspace(): Promise<HostedAppRecord[]> {
      return run((tx) =>
        rows(
          AppRow,
          tx,
          sql`select ${APP_COLUMNS} from hosted_apps
              where workspace_id = ${tenant.workspaceId}::uuid order by created_at`,
        ),
      );
    },
    async create(input: {
      projectId: string;
      tier: HostingTier;
      name: string;
      address: string;
    }): Promise<HostedAppRecord> {
      try {
        const [row] = await run((tx) =>
          rows(
            AppRow,
            tx,
            sql`select ${APP_COLUMNS} from host_studio_app(${input.projectId}::uuid, ${input.tier}, ${input.name}, ${input.address})`,
          ),
        );
        if (row === undefined) throw new HostedStoreError("not_found", "hosted app not created");
        return row;
      } catch (error) {
        if (error instanceof HostedStoreError) throw error;
        return mapError(error);
      }
    },
    async update(appId: string, patch: HostedAppPatch): Promise<HostedAppRecord | null> {
      const sets: SQL[] = [sql`updated_at = now()`];
      if (patch.name !== undefined) sets.push(sql`name = ${patch.name}`);
      if (patch.status !== undefined) sets.push(sql`status = ${patch.status}`);
      if (patch.vercelProjectId !== undefined)
        sets.push(sql`vercel_project_id = ${patch.vercelProjectId}`);
      if (patch.url !== undefined) sets.push(sql`url = ${patch.url}`);
      if (patch.versionId !== undefined) sets.push(sql`version_id = ${patch.versionId}::uuid`);
      if (patch.versionNumber !== undefined)
        sets.push(sql`version_number = ${patch.versionNumber}`);
      if (patch.deploymentId !== undefined) sets.push(sql`deployment_id = ${patch.deploymentId}`);
      if (patch.lastError !== undefined)
        sets.push(
          sql`last_error = ${patch.lastError === null ? null : patch.lastError.slice(0, 500)}`,
        );
      if (patch.deployed === true) sets.push(sql`last_deploy_at = now()`);
      try {
        const [row] = await run((tx) =>
          rows(
            AppRow,
            tx,
            sql`update hosted_apps set ${sql.join(sets, sql`, `)}
                where id = ${appId}::uuid returning ${APP_COLUMNS}`,
          ),
        );
        return row ?? null;
      } catch (error) {
        return mapError(error);
      }
    },
    async setClaim(appId: string, sealed: string): Promise<string | null> {
      const [row] = await run((tx) =>
        rows(
          z.object({ claim_issued_at: Timestamp }),
          tx,
          sql`update hosted_apps set claim_secret = ${sealed}, claim_issued_at = now(), updated_at = now()
              where id = ${appId}::uuid returning claim_issued_at`,
        ),
      );
      return row?.claim_issued_at ?? null;
    },
    async beginDeploy(input: {
      appId: string;
      versionId: string;
      versionNumber: number;
      trigger: HostedDeployTrigger;
      address: string;
      blockedReason: string | null;
    }): Promise<HostedDeploy | null> {
      try {
        const [row] = await run((tx) =>
          rows(
            DeployRow,
            tx,
            sql`select * from begin_hosted_deploy(${input.appId}::uuid, ${input.versionId}::uuid,
                  ${input.versionNumber}, ${input.trigger}, ${input.address}, ${input.blockedReason})`,
          ),
        );
        return row ?? null;
      } catch (error) {
        return mapError(error);
      }
    },
    async updateDeploy(id: string, patch: HostedDeployPatch): Promise<HostedDeploy | null> {
      const sets: SQL[] = [sql`updated_at = now()`];
      if (patch.status !== undefined) sets.push(sql`status = ${patch.status}`);
      if (patch.deploymentId !== undefined) sets.push(sql`deployment_id = ${patch.deploymentId}`);
      if (patch.url !== undefined) sets.push(sql`url = ${patch.url}`);
      if (patch.error !== undefined)
        sets.push(sql`error = ${patch.error === null ? null : patch.error.slice(0, 500)}`);
      const [row] = await run((tx) =>
        rows(
          DeployRow,
          tx,
          sql`update hosted_app_deploys set ${sql.join(sets, sql`, `)}
              where id = ${id}::uuid returning *`,
        ),
      );
      return row ?? null;
    },
    listDeploys(appId: string, limit = 20): Promise<HostedDeploy[]> {
      return run((tx) =>
        rows(
          DeployRow,
          tx,
          sql`select * from hosted_app_deploys where app_id = ${appId}::uuid
              order by created_at desc limit ${limit}`,
        ),
      );
    },
    async unhost(appId: string): Promise<boolean> {
      try {
        const [row] = await run((tx) =>
          rows(
            z.object({ done: z.boolean() }),
            tx,
            sql`select unhost_studio_app(${appId}::uuid) as done`,
          ),
        );
        return row?.done ?? false;
      } catch (error) {
        return mapError(error);
      }
    },
  };
}

export type DbHostedAppStore = ReturnType<typeof createDbHostedAppStore>;

function asApp<T>(db: Database, fn: (tx: Executor) => Promise<T>): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`set local role delegate_app`);
    return fn(tx);
  });
}

const ReportRow = z.object({
  recorded: z.boolean(),
  suspended: z.boolean(),
  limited: z.boolean(),
  vercel_project_id: z.string().nullable(),
});

export async function reportHostedApp(
  db: Database,
  input: { appId: string; reporter: string; reason: ReportReason; note?: string },
): Promise<{
  recorded: boolean;
  suspended: boolean;
  limited: boolean;
  vercelProjectId: string | null;
}> {
  const none = { recorded: false, suspended: false, limited: false, vercelProjectId: null };
  if (!z.uuid().safeParse(input.appId).success) return none;
  const [row] = await asApp(db, (tx) =>
    rows(
      ReportRow,
      tx,
      sql`select * from report_hosted_app(${input.appId}::uuid, ${input.reporter}, ${input.reason}, ${input.note ?? null})`,
    ),
  );
  return row === undefined
    ? none
    : {
        recorded: row.recorded,
        suspended: row.suspended,
        limited: row.limited,
        vercelProjectId: row.vercel_project_id,
      };
}

export async function resolveHostedApp(
  db: Database,
  appId: string,
): Promise<{ name: string; url: string | null; status: string } | null> {
  if (!z.uuid().safeParse(appId).success) return null;
  const [row] = await asApp(db, (tx) =>
    rows(
      z.object({ name: z.string(), url: z.string().nullable(), status: z.string() }),
      tx,
      sql`select * from resolve_hosted_app(${appId}::uuid)`,
    ),
  );
  return row ?? null;
}

export async function hostedClaimSecret(
  db: Database,
  appId: string,
): Promise<{ sealed: string; issuedAt: string } | null> {
  if (!z.uuid().safeParse(appId).success) return null;
  const [row] = await asApp(db, (tx) =>
    rows(
      z.object({ sealed: z.string().nullable(), issued_at: MaybeTimestamp }),
      tx,
      sql`select * from hosted_app_claim_secret(${appId}::uuid)`,
    ),
  );
  if (row?.sealed == null || row.issued_at === null) return null;
  return { sealed: row.sealed, issuedAt: row.issued_at };
}

export async function markHostedAppClaimed(db: Database, appId: string): Promise<boolean> {
  if (!z.uuid().safeParse(appId).success) return false;
  const [row] = await asApp(db, (tx) =>
    rows(
      z.object({ done: z.boolean() }),
      tx,
      sql`select mark_hosted_app_claimed(${appId}::uuid) as done`,
    ),
  );
  return row?.done ?? false;
}
