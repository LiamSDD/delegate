import {
  DeployRecordSchema,
  DeployTargetSchema,
  HostingConnectionSchema,
  PreviewRecordSchema,
  type DeployRecord,
  type DeployStatus,
  type DeployTarget,
  type DeployTrigger,
  type HostingConnection,
  type HostingTier,
  type PreviewRecord,
  type PreviewStatus,
} from "@delegate/studio";
import { sql, type SQL } from "drizzle-orm";
import { z } from "zod";

import { withTenant, type Database } from "../client";

export interface DeployTenant {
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

const ConnectionRow = z
  .object({
    account_name: z.string(),
    account_username: z.string(),
    team_id: z.string().nullable(),
    team_name: z.string().nullable(),
    key_tail: z.string(),
    updated_at: Timestamp,
  })
  .transform((row) =>
    HostingConnectionSchema.parse({
      provider: "vercel",
      accountName: row.account_name,
      username: row.account_username,
      teamId: row.team_id,
      teamName: row.team_name,
      keyTail: row.key_tail,
      connectedAt: row.updated_at,
    }),
  );

const TargetRow = z
  .object({
    project_id: z.string(),
    tier: z.enum(["kit", "code"]),
    provider_project_id: z.string().nullable(),
    provider_project_name: z.string().nullable(),
    auto_deploy: z.boolean(),
  })
  .transform((row) =>
    DeployTargetSchema.parse({
      projectId: row.project_id,
      tier: row.tier,
      providerProjectId: row.provider_project_id,
      providerProjectName: row.provider_project_name,
      autoDeploy: row.auto_deploy,
    }),
  );

const DeployRow = z
  .object({
    id: z.string(),
    project_id: z.string(),
    version_id: z.string(),
    version_number: z.coerce.number(),
    trigger: z.string(),
    status: z.string(),
    provider_deployment_id: z.string().nullable(),
    url: z.string().nullable(),
    error: z.string().nullable(),
    created_at: Timestamp,
    updated_at: Timestamp,
  })
  .transform((row) =>
    DeployRecordSchema.parse({
      id: row.id,
      projectId: row.project_id,
      versionId: row.version_id,
      versionNumber: row.version_number,
      trigger: row.trigger,
      status: row.status,
      deploymentId: row.provider_deployment_id,
      url: row.url,
      error: row.error,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    }),
  );

const PreviewRow = z
  .object({
    id: z.string(),
    project_id: z.string(),
    tier: z.string(),
    version_id: z.string(),
    sandbox_kind: z.string(),
    sandbox_id: z.string().nullable(),
    port: z.coerce.number(),
    url: z.string().nullable(),
    status: z.string(),
    error: z.string().nullable(),
    started_at: Timestamp,
    expires_at: Timestamp,
  })
  .transform((row) =>
    PreviewRecordSchema.parse({
      id: row.id,
      projectId: row.project_id,
      tier: row.tier,
      versionId: row.version_id,
      sandboxKind: row.sandbox_kind,
      sandboxId: row.sandbox_id,
      port: row.port,
      url: row.url,
      status: row.status,
      error: row.error,
      startedAt: row.started_at,
      expiresAt: row.expires_at,
    }),
  );

const SealedRow = z.object({ sealed: z.string().nullable() });

const DEPLOY_COLUMNS = sql.raw(
  "id, project_id, version_id, version_number, trigger, status, provider_deployment_id, url, error, created_at, updated_at",
);
const PREVIEW_COLUMNS = sql.raw(
  "id, project_id, tier, version_id, sandbox_kind, sandbox_id, port, url, status, error, started_at, expires_at",
);
const TARGET_COLUMNS = sql.raw(
  "project_id, tier, provider_project_id, provider_project_name, auto_deploy",
);

export interface SealedConnectionInput {
  ciphertext: string;
  keyTail: string;
  accountId: string;
  accountName: string;
  username: string;
  teamId: string | null;
  teamName: string | null;
}

export interface NewDeploy {
  projectId: string;
  versionId: string;
  versionNumber: number;
  trigger: DeployTrigger;
}

export interface DeployPatch {
  status?: DeployStatus;
  deploymentId?: string | null;
  url?: string | null;
  error?: string | null;
}

export interface NewPreview {
  projectId: string;
  tier: HostingTier;
  versionId: string;
  sandboxKind: "local" | "vercel";
  port: number;
  expiresAt: Date;
}

export interface PreviewPatch {
  sandboxId?: string | null;
  url?: string | null;
  status?: PreviewStatus;
  error?: string | null;
}

export interface DbDeployStore {
  connection(): Promise<HostingConnection | null>;
  sealedToken(): Promise<string | null>;
  saveConnection(input: SealedConnectionInput): Promise<HostingConnection>;
  removeConnection(): Promise<boolean>;
  target(projectId: string): Promise<DeployTarget | null>;
  ensureTarget(projectId: string, tier: HostingTier): Promise<DeployTarget>;
  linkTarget(projectId: string, providerProjectId: string, name: string): Promise<DeployTarget>;
  setAutoDeploy(projectId: string, on: boolean): Promise<DeployTarget | null>;
  createDeploy(input: NewDeploy): Promise<DeployRecord | null>;
  updateDeploy(id: string, patch: DeployPatch): Promise<DeployRecord | null>;
  getDeploy(projectId: string, id: string): Promise<DeployRecord | null>;
  listDeploys(projectId: string, limit: number): Promise<DeployRecord[]>;
  createPreview(input: NewPreview): Promise<PreviewRecord>;
  updatePreview(id: string, patch: PreviewPatch): Promise<PreviewRecord | null>;
  latestPreview(projectId: string): Promise<PreviewRecord | null>;
}

function messageOf(error: unknown): string {
  const parts: string[] = [];
  let current: unknown = error;
  for (let depth = 0; depth < 5 && current instanceof Error; depth += 1) {
    parts.push(current.message);
    current = current.cause;
  }
  return parts.join(" | ");
}

export class DeployStoreError extends Error {
  override readonly name = "DeployStoreError";
  constructor(
    readonly code: "not_found" | "forbidden",
    message: string,
  ) {
    super(message);
  }
}

function mapped(error: unknown): never {
  const message = messageOf(error);
  if (/studio project not found|no deploy target/.test(message))
    throw new DeployStoreError("not_found", "That project is not in this workspace.");
  if (/row-level security|permission denied/.test(message))
    throw new DeployStoreError("forbidden", "Your role cannot change hosting for this workspace.");
  throw error instanceof Error ? error : new Error(message);
}

function setClauses(entries: readonly (readonly [string, unknown])[]): SQL {
  const parts = entries.map(([column, value]) => sql`${sql.raw(column)} = ${value}`);
  return sql.join([...parts, sql`updated_at = now()`], sql`, `);
}

export function createDbDeployStore(db: Database, tenant: DeployTenant): DbDeployStore {
  const tx = <T>(fn: (query: Executor) => Promise<T>): Promise<T> =>
    withTenant(db, tenant.userId, fn).catch(mapped);
  const workspaceId = tenant.workspaceId;

  return {
    async connection() {
      const [row] = await tx((query) =>
        rows(
          ConnectionRow,
          query,
          sql`select account_name, account_username, team_id, team_name, key_tail, updated_at
              from hosting_connections where workspace_id = ${workspaceId}`,
        ),
      );
      return row ?? null;
    },
    async sealedToken() {
      const [row] = await tx((query) =>
        rows(SealedRow, query, sql`select hosting_connection_secret(${workspaceId}) as sealed`),
      );
      return row?.sealed ?? null;
    },
    async saveConnection(input) {
      const [row] = await tx(async (query) => {
        await query.execute(
          sql`delete from hosting_connections where workspace_id = ${workspaceId}`,
        );
        await query.execute(
          sql`insert into hosting_connections
                (workspace_id, provider, ciphertext, key_tail, account_id, account_name, account_username, team_id, team_name)
              values (${workspaceId}, 'vercel', ${input.ciphertext}, ${input.keyTail}, ${input.accountId},
                      ${input.accountName}, ${input.username}, ${input.teamId}, ${input.teamName})`,
        );
        return rows(
          ConnectionRow,
          query,
          sql`select account_name, account_username, team_id, team_name, key_tail, updated_at
              from hosting_connections where workspace_id = ${workspaceId}`,
        );
      });
      if (row === undefined)
        throw new DeployStoreError(
          "forbidden",
          "Your role cannot change hosting for this workspace.",
        );
      return row;
    },
    async removeConnection() {
      const result = await tx((query) =>
        rows(
          z.object({ workspace_id: z.string() }),
          query,
          sql`delete from hosting_connections where workspace_id = ${workspaceId} returning workspace_id`,
        ),
      );
      return result.length > 0;
    },
    async target(projectId) {
      const [row] = await tx((query) =>
        rows(
          TargetRow,
          query,
          sql`select ${TARGET_COLUMNS} from studio_deploy_targets
              where project_id = ${projectId} and workspace_id = ${workspaceId}`,
        ),
      );
      return row ?? null;
    },
    async ensureTarget(projectId, tier) {
      const [row] = await tx(async (query) => {
        const existing = await rows(
          TargetRow,
          query,
          sql`select ${TARGET_COLUMNS} from studio_deploy_targets
              where project_id = ${projectId} and workspace_id = ${workspaceId}`,
        );
        if (existing.length > 0) return existing;
        return rows(
          TargetRow,
          query,
          sql`insert into studio_deploy_targets (project_id, workspace_id, tier)
              values (${projectId}, ${workspaceId}, ${tier})
              returning ${TARGET_COLUMNS}`,
        );
      });
      if (row === undefined)
        throw new DeployStoreError("not_found", "That project is not in this workspace.");
      return row;
    },
    async linkTarget(projectId, providerProjectId, name) {
      const [row] = await tx((query) =>
        rows(
          TargetRow,
          query,
          sql`update studio_deploy_targets
              set ${setClauses([
                ["provider_project_id", providerProjectId],
                ["provider_project_name", name],
              ])}
              where project_id = ${projectId} and workspace_id = ${workspaceId}
              returning ${TARGET_COLUMNS}`,
        ),
      );
      if (row === undefined)
        throw new DeployStoreError("not_found", "That project is not in this workspace.");
      return row;
    },
    async setAutoDeploy(projectId, on) {
      const [row] = await tx((query) =>
        rows(
          TargetRow,
          query,
          sql`update studio_deploy_targets set ${setClauses([["auto_deploy", on]])}
              where project_id = ${projectId} and workspace_id = ${workspaceId}
              returning ${TARGET_COLUMNS}`,
        ),
      );
      return row ?? null;
    },
    async createDeploy(input) {
      const [row] = await tx((query) =>
        rows(
          DeployRow,
          query,
          sql`insert into studio_deploys (workspace_id, project_id, version_id, version_number, trigger)
              values (${workspaceId}, ${input.projectId}, ${input.versionId}, ${input.versionNumber}, ${input.trigger})
              on conflict (project_id, version_id) where trigger = 'auto' do nothing
              returning ${DEPLOY_COLUMNS}`,
        ),
      );
      return row ?? null;
    },
    async updateDeploy(id, patch) {
      const entries: (readonly [string, unknown])[] = [];
      if (patch.status !== undefined) entries.push(["status", patch.status]);
      if (patch.deploymentId !== undefined)
        entries.push(["provider_deployment_id", patch.deploymentId]);
      if (patch.url !== undefined) entries.push(["url", patch.url]);
      if (patch.error !== undefined) entries.push(["error", patch.error?.slice(0, 500) ?? null]);
      const [row] = await tx((query) =>
        rows(
          DeployRow,
          query,
          sql`update studio_deploys set ${setClauses(entries)}
              where id = ${id} and workspace_id = ${workspaceId}
              returning ${DEPLOY_COLUMNS}`,
        ),
      );
      return row ?? null;
    },
    async getDeploy(projectId, id) {
      const [row] = await tx((query) =>
        rows(
          DeployRow,
          query,
          sql`select ${DEPLOY_COLUMNS} from studio_deploys
              where id = ${id} and project_id = ${projectId} and workspace_id = ${workspaceId}`,
        ),
      );
      return row ?? null;
    },
    listDeploys(projectId, limit) {
      return tx((query) =>
        rows(
          DeployRow,
          query,
          sql`select ${DEPLOY_COLUMNS} from studio_deploys
              where project_id = ${projectId} and workspace_id = ${workspaceId}
              order by created_at desc, id desc limit ${Math.max(1, Math.min(limit, 50))}`,
        ),
      );
    },
    async createPreview(input) {
      const [row] = await tx((query) =>
        rows(
          PreviewRow,
          query,
          sql`insert into studio_previews (workspace_id, project_id, tier, version_id, sandbox_kind, port, expires_at)
              values (${workspaceId}, ${input.projectId}, ${input.tier}, ${input.versionId},
                      ${input.sandboxKind}, ${input.port}, ${input.expiresAt.toISOString()})
              returning ${PREVIEW_COLUMNS}`,
        ),
      );
      if (row === undefined)
        throw new DeployStoreError("not_found", "That project is not in this workspace.");
      return row;
    },
    async updatePreview(id, patch) {
      const entries: (readonly [string, unknown])[] = [];
      if (patch.sandboxId !== undefined) entries.push(["sandbox_id", patch.sandboxId]);
      if (patch.url !== undefined) entries.push(["url", patch.url]);
      if (patch.status !== undefined) entries.push(["status", patch.status]);
      if (patch.error !== undefined) entries.push(["error", patch.error?.slice(0, 500) ?? null]);
      const [row] = await tx((query) =>
        rows(
          PreviewRow,
          query,
          sql`update studio_previews set ${setClauses(entries)}
              where id = ${id} and workspace_id = ${workspaceId}
              returning ${PREVIEW_COLUMNS}`,
        ),
      );
      return row ?? null;
    },
    async latestPreview(projectId) {
      const [row] = await tx((query) =>
        rows(
          PreviewRow,
          query,
          sql`select ${PREVIEW_COLUMNS} from studio_previews
              where project_id = ${projectId} and workspace_id = ${workspaceId}
              order by started_at desc, id desc limit 1`,
        ),
      );
      return row ?? null;
    },
  };
}
