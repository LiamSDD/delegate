import { createHash } from "node:crypto";

import { count, eq, isNull, sql } from "drizzle-orm";
import { pgTable, uuid, type AnyPgColumn, type PgTable } from "drizzle-orm/pg-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";

import { withTenant } from "./client";
import {
  a2aPushConfigs,
  apiTokens,
  idempotencyKeys,
  webhookDeliveries,
  webhookEndpoints,
  approvals,
  artifacts,
  assistants,
  auditLog,
  buildBatchItems,
  buildSources,
  chunks,
  customAgents,
  documents,
  githubInstallations,
  mcpConnectors,
  members,
  memories,
  modelCredentials,
  modelRoleAssignments,
  modelSettings,
  modelSpend,
  modelSpendRuns,
  oauthCodes,
  oauthGrants,
  orgs,
  playbooks,
  policies,
  runEvents,
  runs,
  studioAiKeys,
  studioBlobs,
  studioEmbeds,
  studioPageViews,
  studioProjects,
  studioProjectSettings,
  studioPublications,
  studioReports,
  studioVersionBookmarks,
  studioVersions,
  users,
  workspaceSettings,
  workspaceSkills,
  workspaces,
} from "./schema";
import { seedMember, seedUser, seedWorkspaceContent } from "./testing/fixtures";
import {
  asAppLogin,
  createTestDb,
  expectDatabaseError,
  rowsOf,
  type TestDb,
} from "./testing/pglite";

const ERASED_DIRECTLY = [
  "audit_log",
  "runs",
  "assistants",
  "documents",
  "memories",
  "playbooks",
  "policies",
  "mcp_connectors",
  "github_installations",
  "api_tokens",
  "webhook_deliveries",
  "webhook_endpoints",
  "idempotency_keys",
  "workspace_settings",
  "studio_projects",
  "studio_code_projects",
  "studio_embeds",
  "studio_embed_snapshots",
  "model_credentials",
  "model_settings",
  "model_spend",
  "model_spend_runs",
  "custom_agents",
  "studio_attachments",
  "hosting_connections",
  "studio_deploy_targets",
  "studio_previews",
  "hosted_apps",
  "oauth_grants",
  "oauth_codes",
  "build_batch_items",
  "build_sources",
] as const;

const ERASED_BY_CASCADE = [
  "studio_deploys",
  "hosted_app_deploys",
  "hosted_app_reports",
  "run_events",
  "artifacts",
  "approvals",
  "chunks",
  "studio_versions",
  "studio_blobs",
  "studio_ai_keys",
  "studio_publications",
  "studio_reports",
  "studio_code_versions",
  "studio_code_builds",
  "studio_public_links",
  "studio_public_reports",
  "model_role_assignments",
  "a2a_push_configs",
  "workspace_skills",
  "studio_project_settings",
  "studio_version_bookmarks",
  "studio_page_views",
  "agent_tasks",
  "agent_task_runs",
  "agent_workflows",
  "agent_workflow_runs",
  "agent_workflow_events",
  "agent_knowledge",
  "agent_memories",
  "agent_api_keys",
  "studio_project_services",
  "studio_data_tables",
  "studio_data_rows",
  "studio_data_keys",
  "studio_project_secrets",
  "studio_project_integrations",
  "studio_app_users",
  "studio_app_sessions",
  "studio_app_password_resets",
  "studio_app_buckets",
  "studio_app_files",
  "studio_app_invites",
  "studio_project_domains",
  "studio_app_traffic",
  "studio_app_visitors",
  "studio_app_errors",
] as const;

const KEPT = ["members", "studio_sandbox_cpu"] as const;

const workspaceOnly = (name: string) => pgTable(name, { workspaceId: uuid("workspace_id") });
const studioCodeProjectsTable = workspaceOnly("studio_code_projects");
const studioCodeVersionsTable = workspaceOnly("studio_code_versions");
const studioCodeBuildsTable = workspaceOnly("studio_code_builds");
const studioPublicLinksTable = workspaceOnly("studio_public_links");
const studioPublicReportsTable = workspaceOnly("studio_public_reports");
const studioSandboxCpuTable = workspaceOnly("studio_sandbox_cpu");
const studioEmbedSnapshotsTable = workspaceOnly("studio_embed_snapshots");
const studioAttachmentsTable = workspaceOnly("studio_attachments");
const hostingConnectionsTable = workspaceOnly("hosting_connections");
const studioDeployTargetsTable = workspaceOnly("studio_deploy_targets");
const studioDeploysTable = workspaceOnly("studio_deploys");
const studioPreviewsTable = workspaceOnly("studio_previews");
const hostedAppsTable = workspaceOnly("hosted_apps");
const hostedAppDeploysTable = workspaceOnly("hosted_app_deploys");
const hostedAppReportsTable = workspaceOnly("hosted_app_reports");
const agentTasksTable = workspaceOnly("agent_tasks");
const agentTaskRunsTable = workspaceOnly("agent_task_runs");
const agentWorkflowsTable = workspaceOnly("agent_workflows");
const agentWorkflowRunsTable = workspaceOnly("agent_workflow_runs");
const agentWorkflowEventsTable = workspaceOnly("agent_workflow_events");
const agentKnowledgeTable = workspaceOnly("agent_knowledge");
const agentMemoriesTable = workspaceOnly("agent_memories");
const agentApiKeysTable = workspaceOnly("agent_api_keys");
const studioProjectServicesTable = workspaceOnly("studio_project_services");
const studioDataTablesTable = workspaceOnly("studio_data_tables");
const studioDataRowsTable = workspaceOnly("studio_data_rows");
const studioDataKeysTable = workspaceOnly("studio_data_keys");
const studioProjectSecretsTable = workspaceOnly("studio_project_secrets");
const studioProjectIntegrationsTable = workspaceOnly("studio_project_integrations");
const studioAppUsersTable = workspaceOnly("studio_app_users");
const studioAppSessionsTable = workspaceOnly("studio_app_sessions");
const studioAppPasswordResetsTable = workspaceOnly("studio_app_password_resets");
const studioAppBucketsTable = workspaceOnly("studio_app_buckets");
const studioAppFilesTable = workspaceOnly("studio_app_files");
const studioAppInvitesTable = workspaceOnly("studio_app_invites");
const studioProjectDomainsTable = workspaceOnly("studio_project_domains");
const studioAppTrafficTable = workspaceOnly("studio_app_traffic");
const studioAppVisitorsTable = workspaceOnly("studio_app_visitors");
const studioAppErrorsTable = workspaceOnly("studio_app_errors");

const receiptSchema = z.object({
  receipt: z.number().int().positive(),
  counts: z.record(z.string(), z.number().int().nonnegative()),
});

const WORKSPACE_TABLES: [string, PgTable, AnyPgColumn][] = [
  ["runs", runs, runs.workspaceId],
  ["run_events", runEvents, runEvents.workspaceId],
  ["artifacts", artifacts, artifacts.workspaceId],
  ["approvals", approvals, approvals.workspaceId],
  ["assistants", assistants, assistants.workspaceId],
  ["documents", documents, documents.workspaceId],
  ["chunks", chunks, chunks.workspaceId],
  ["memories", memories, memories.workspaceId],
  ["playbooks", playbooks, playbooks.workspaceId],
  ["policies", policies, policies.workspaceId],
  ["mcp_connectors", mcpConnectors, mcpConnectors.workspaceId],
  ["github_installations", githubInstallations, githubInstallations.workspaceId],
  ["api_tokens", apiTokens, apiTokens.workspaceId],
  ["webhook_endpoints", webhookEndpoints, webhookEndpoints.workspaceId],
  ["webhook_deliveries", webhookDeliveries, webhookDeliveries.workspaceId],
  ["idempotency_keys", idempotencyKeys, idempotencyKeys.workspaceId],
  ["workspace_settings", workspaceSettings, workspaceSettings.workspaceId],
  ["audit_log", auditLog, auditLog.workspaceId],
  ["members", members, members.workspaceId],
  ["studio_projects", studioProjects, studioProjects.workspaceId],
  ["studio_versions", studioVersions, studioVersions.workspaceId],
  ["studio_blobs", studioBlobs, studioBlobs.workspaceId],
  ["studio_ai_keys", studioAiKeys, studioAiKeys.workspaceId],
  ["studio_publications", studioPublications, studioPublications.workspaceId],
  ["studio_reports", studioReports, studioReports.workspaceId],
  ["studio_code_projects", studioCodeProjectsTable, studioCodeProjectsTable.workspaceId],
  ["studio_code_versions", studioCodeVersionsTable, studioCodeVersionsTable.workspaceId],
  ["studio_code_builds", studioCodeBuildsTable, studioCodeBuildsTable.workspaceId],
  ["studio_public_links", studioPublicLinksTable, studioPublicLinksTable.workspaceId],
  ["studio_public_reports", studioPublicReportsTable, studioPublicReportsTable.workspaceId],
  ["studio_sandbox_cpu", studioSandboxCpuTable, studioSandboxCpuTable.workspaceId],
  ["studio_embeds", studioEmbeds, studioEmbeds.workspaceId],
  ["studio_embed_snapshots", studioEmbedSnapshotsTable, studioEmbedSnapshotsTable.workspaceId],
  ["model_credentials", modelCredentials, modelCredentials.workspaceId],
  ["model_role_assignments", modelRoleAssignments, modelRoleAssignments.workspaceId],
  ["model_settings", modelSettings, modelSettings.workspaceId],
  ["model_spend", modelSpend, modelSpend.workspaceId],
  ["model_spend_runs", modelSpendRuns, modelSpendRuns.workspaceId],
  ["custom_agents", customAgents, customAgents.workspaceId],
  ["studio_attachments", studioAttachmentsTable, studioAttachmentsTable.workspaceId],
  ["hosting_connections", hostingConnectionsTable, hostingConnectionsTable.workspaceId],
  ["studio_deploy_targets", studioDeployTargetsTable, studioDeployTargetsTable.workspaceId],
  ["studio_deploys", studioDeploysTable, studioDeploysTable.workspaceId],
  ["studio_previews", studioPreviewsTable, studioPreviewsTable.workspaceId],
  ["hosted_apps", hostedAppsTable, hostedAppsTable.workspaceId],
  ["hosted_app_deploys", hostedAppDeploysTable, hostedAppDeploysTable.workspaceId],
  ["hosted_app_reports", hostedAppReportsTable, hostedAppReportsTable.workspaceId],
  ["oauth_grants", oauthGrants, oauthGrants.workspaceId],
  ["oauth_codes", oauthCodes, oauthCodes.workspaceId],
  ["a2a_push_configs", a2aPushConfigs, a2aPushConfigs.workspaceId],
  ["build_batch_items", buildBatchItems, buildBatchItems.workspaceId],
  ["build_sources", buildSources, buildSources.workspaceId],
  ["workspace_skills", workspaceSkills, workspaceSkills.workspaceId],
  ["studio_project_settings", studioProjectSettings, studioProjectSettings.workspaceId],
  ["studio_version_bookmarks", studioVersionBookmarks, studioVersionBookmarks.workspaceId],
  ["studio_page_views", studioPageViews, studioPageViews.workspaceId],
  ["agent_tasks", agentTasksTable, agentTasksTable.workspaceId],
  ["agent_task_runs", agentTaskRunsTable, agentTaskRunsTable.workspaceId],
  ["agent_workflows", agentWorkflowsTable, agentWorkflowsTable.workspaceId],
  ["agent_workflow_runs", agentWorkflowRunsTable, agentWorkflowRunsTable.workspaceId],
  ["agent_workflow_events", agentWorkflowEventsTable, agentWorkflowEventsTable.workspaceId],
  ["agent_knowledge", agentKnowledgeTable, agentKnowledgeTable.workspaceId],
  ["agent_memories", agentMemoriesTable, agentMemoriesTable.workspaceId],
  ["agent_api_keys", agentApiKeysTable, agentApiKeysTable.workspaceId],
  ["studio_project_services", studioProjectServicesTable, studioProjectServicesTable.workspaceId],
  ["studio_data_tables", studioDataTablesTable, studioDataTablesTable.workspaceId],
  ["studio_data_rows", studioDataRowsTable, studioDataRowsTable.workspaceId],
  ["studio_data_keys", studioDataKeysTable, studioDataKeysTable.workspaceId],
  ["studio_project_secrets", studioProjectSecretsTable, studioProjectSecretsTable.workspaceId],
  [
    "studio_project_integrations",
    studioProjectIntegrationsTable,
    studioProjectIntegrationsTable.workspaceId,
  ],
  ["studio_app_users", studioAppUsersTable, studioAppUsersTable.workspaceId],
  ["studio_app_sessions", studioAppSessionsTable, studioAppSessionsTable.workspaceId],
  [
    "studio_app_password_resets",
    studioAppPasswordResetsTable,
    studioAppPasswordResetsTable.workspaceId,
  ],
  ["studio_app_buckets", studioAppBucketsTable, studioAppBucketsTable.workspaceId],
  ["studio_app_files", studioAppFilesTable, studioAppFilesTable.workspaceId],
  ["studio_app_invites", studioAppInvitesTable, studioAppInvitesTable.workspaceId],
  ["studio_project_domains", studioProjectDomainsTable, studioProjectDomainsTable.workspaceId],
  ["studio_app_traffic", studioAppTrafficTable, studioAppTrafficTable.workspaceId],
  ["studio_app_visitors", studioAppVisitorsTable, studioAppVisitorsTable.workspaceId],
  ["studio_app_errors", studioAppErrorsTable, studioAppErrorsTable.workspaceId],
];

describe("delete_workspace_data", () => {
  let harness: Awaited<ReturnType<typeof createTestDb>>;
  let db: TestDb;
  const ids = { ownerA: "", adminA: "", operatorA: "", viewerA: "", ownerB: "", outsider: "" };
  let agentId = "";
  let a: Awaited<ReturnType<typeof seedWorkspaceContent>>;
  let b: Awaited<ReturnType<typeof seedWorkspaceContent>>;
  let agentWorkspace: Awaited<ReturnType<typeof seedWorkspaceContent>>;

  async function fill(workspaceId: string, runId: string, userId: string, label: string) {
    const [child] = await db
      .insert(runs)
      .values({
        workspaceId,
        mission: "xray",
        input: { label },
        createdBy: userId,
        parentRunId: runId,
      })
      .returning({ id: runs.id });
    if (!child) throw new Error("child run not created");
    await db
      .insert(runEvents)
      .values({ runId: child.id, workspaceId, seq: 1, type: "run.created" });
    await db.insert(memories).values({
      workspaceId,
      runId,
      key: "run-fact",
      value: { label },
      createdByAgent: "researcher",
    });
    await db.insert(assistants).values([
      {
        workspaceId,
        runId,
        name: `Run assistant ${label}`,
        collection: `run-${label}`,
        config: {},
      },
      { workspaceId, name: `Loose assistant ${label}`, collection: `loose-${label}`, config: {} },
    ]);
    await db.insert(mcpConnectors).values({
      workspaceId,
      createdBy: userId,
      name: `tickets-${label}`,
      url: `https://mcp.${label}.example/mcp`,
    });
    await db.insert(githubInstallations).values({
      workspaceId,
      installationId: label === "a" ? 101 : 202,
      accountLogin: `acme-${label}`,
      accountType: "Organization",
      repositorySelection: "all",
    });
    const [endpoint] = await db
      .insert(webhookEndpoints)
      .values({
        workspaceId,
        createdBy: userId,
        url: `https://hooks.${label}.example/delegate`,
        origin: `https://hooks.${label}.example`,
        events: ["run.completed"],
        secretCiphertext: `ciphertext-${label}`,
      })
      .returning({ id: webhookEndpoints.id });
    if (!endpoint) throw new Error("webhook endpoint was not created");
    await db.insert(webhookDeliveries).values({
      workspaceId,
      endpointId: endpoint.id,
      eventType: "webhook.test",
      eventKey: `test-${label}`,
      data: { label },
      nextAttemptAt: new Date(),
    });
    await db.insert(idempotencyKeys).values({
      workspaceId,
      createdBy: userId,
      key: `key-${label}`,
      requestHash: (label === "a" ? "c" : "d").repeat(64),
      lockedUntil: new Date(),
      expiresAt: new Date(Date.now() + 86_400_000),
    });
    await db.insert(apiTokens).values({
      workspaceId,
      createdBy: userId,
      name: `token ${label}`,
      prefix: `dlg_${label.repeat(8)}`,
      tokenHash: (label === "a" ? "a" : "b").repeat(64),
    });
    await db
      .insert(workspaceSettings)
      .values({ workspaceId, autoApprovePlans: true, runsPausedAt: new Date() });
    await db
      .insert(workspaceSkills)
      .values({ workspaceId, name: `skill-${label}`, body: `How we work in ${label}` });
    await db.insert(playbooks).values({
      workspaceId,
      scope: "workspace",
      key: "company-xray:default",
      version: 1,
      content: { label },
    });
  }

  async function tally(workspaceId: string): Promise<Record<string, number>> {
    const totals: Record<string, number> = {};
    for (const [name, table, column] of WORKSPACE_TABLES) {
      const [row] = await db.select({ n: count() }).from(table).where(eq(column, workspaceId));
      totals[name] = row?.n ?? 0;
    }
    return totals;
  }

  function erase(userId: string, workspaceId: string) {
    return asAppLogin(db, () =>
      withTenant(db, userId, async (tx) => {
        const [row] = await rowsOf(
          z.object({ result: receiptSchema }),
          tx.execute(sql`select delete_workspace_data(${workspaceId}::uuid) as result`),
        );
        if (!row) throw new Error("delete_workspace_data returned no row");
        return row.result;
      }),
    );
  }

  beforeAll(async () => {
    harness = await createTestDb();
    db = harness.db;
    for (const name of Object.keys(ids) as (keyof typeof ids)[])
      ids[name] = (await seedUser(db, name)).id;
    a = await seedWorkspaceContent(db, "a", ids.ownerA);
    b = await seedWorkspaceContent(db, "b", ids.ownerB);
    await seedMember(db, a.workspace.id, ids.ownerA, "owner");
    await seedMember(db, a.workspace.id, ids.adminA, "admin");
    await seedMember(db, a.workspace.id, ids.operatorA, "operator");
    await seedMember(db, a.workspace.id, ids.viewerA, "viewer");
    await seedMember(db, b.workspace.id, ids.ownerB, "owner");
    await fill(a.workspace.id, a.run.id, ids.ownerA, "a");
    await fill(b.workspace.id, b.run.id, ids.ownerB, "b");
    await db.insert(playbooks).values({
      workspaceId: null,
      scope: "house",
      key: "company-xray:default",
      version: 1,
      content: { scope: "house" },
    });
    const [agent] = await db
      .insert(users)
      .values({ displayName: "Agent", kind: "agent" })
      .returning({ id: users.id });
    if (!agent) throw new Error("agent not created");
    agentId = agent.id;
    agentWorkspace = await seedWorkspaceContent(db, "agent", ids.outsider);
    await seedMember(db, agentWorkspace.workspace.id, agentId, "owner");
  });

  afterAll(async () => {
    await harness.client.close();
  });

  it("covers every table that carries a workspace id", async () => {
    const tables = (
      await rowsOf(
        z.object({ table_name: z.string() }),
        db.execute(
          sql`select c.table_name from information_schema.columns c
              join information_schema.tables t
                on t.table_schema = c.table_schema and t.table_name = c.table_name
              where c.table_schema = 'public' and c.column_name = 'workspace_id'
                and t.table_type = 'BASE TABLE'
              order by c.table_name`,
        ),
      )
    ).map((row) => row.table_name);
    const handled = new Set<string>([...ERASED_DIRECTLY, ...ERASED_BY_CASCADE, ...KEPT]);
    expect(
      tables.filter((table) => !handled.has(table)),
      "these tables hold workspace data that delete_workspace_data() neither deletes nor is told to keep: extend the function in a new migration, or list the table as kept with a reason",
    ).toEqual([]);
    expect(WORKSPACE_TABLES.map(([name]) => name).sort()).toEqual([...handled].sort());

    const [definition] = await rowsOf(
      z.object({ body: z.string() }),
      db.execute(
        sql`select pg_get_functiondef('public.delete_workspace_data(uuid)'::regprocedure) as body`,
      ),
    );
    for (const table of ERASED_DIRECTLY)
      expect(definition?.body, table).toMatch(
        new RegExp(
          `DELETE FROM public\\.${table} \\w+\\s+WHERE \\w+\\.workspace_id = p_workspace_id`,
        ),
      );

    const cascades = await rowsOf(
      z.object({ child: z.string(), parent: z.string() }),
      db.execute(
        sql`select child.relname as child, parent.relname as parent
            from pg_constraint fk
            join pg_class child on child.oid = fk.conrelid
            join pg_class parent on parent.oid = fk.confrelid
            where fk.contype = 'f' and fk.confdeltype = 'c'`,
      ),
    );
    const reached = new Set<string>(ERASED_DIRECTLY.filter((table) => table !== "audit_log"));
    for (let grew = true; grew;) {
      grew = false;
      for (const fk of cascades)
        if (reached.has(fk.parent) && !reached.has(fk.child)) {
          reached.add(fk.child);
          grew = true;
        }
    }
    for (const table of ERASED_BY_CASCADE)
      expect(reached.has(table), `${table} must cascade from a table the function deletes`).toBe(
        true,
      );
  });

  it("is not executable outside the app role", async () => {
    await expectDatabaseError(
      asAppLogin(db, () => db.execute(sql`select delete_workspace_data(${a.workspace.id}::uuid)`)),
      /permission denied for function delete_workspace_data/,
    );
  });

  it("hides workspaces the caller does not belong to and changes nothing", async () => {
    const before = await tally(b.workspace.id);
    await expectDatabaseError(erase(ids.outsider, b.workspace.id), /workspace not found/);
    await expectDatabaseError(erase(ids.ownerA, b.workspace.id), /workspace not found/);
    expect(await tally(b.workspace.id)).toEqual(before);
  });

  it("requires the owner: admins, operators and viewers are refused", async () => {
    const before = await tally(a.workspace.id);
    for (const user of [ids.adminA, ids.operatorA, ids.viewerA])
      await expectDatabaseError(erase(user, a.workspace.id), /requires the workspace owner/);
    expect(await tally(a.workspace.id)).toEqual(before);
  });

  it("refuses an agent identity even when it owns the workspace", async () => {
    const before = await tally(agentWorkspace.workspace.id);
    await expectDatabaseError(
      erase(agentId, agentWorkspace.workspace.id),
      /agents cannot delete workspace data/,
    );
    expect(await tally(agentWorkspace.workspace.id)).toEqual(before);
  });

  it("does not open the append-only guard for a session that sets the flag itself", async () => {
    await expectDatabaseError(
      db.transaction(async (tx) => {
        await tx.execute(sql`select set_config('delegate.workspace_erasure', 'on', true)`);
        await tx.execute(sql`delete from run_events where run_id = ${a.run.id}`);
      }),
      /run_events is append-only: DELETE is not allowed/,
    );
    await expectDatabaseError(
      db.transaction(async (tx) => {
        await tx.execute(sql`select set_config('delegate.workspace_erasure', 'on', true)`);
        await tx.execute(sql`delete from audit_log where workspace_id = ${a.workspace.id}`);
      }),
      /audit_log is append-only: DELETE is not allowed/,
    );
  });

  it("deletes one workspace's data and leaves every other workspace untouched", async () => {
    const otherBefore = await tally(b.workspace.id);
    const agentBefore = await tally(agentWorkspace.workspace.id);
    const before = await tally(a.workspace.id);
    expect(before).toMatchObject({
      runs: 2,
      run_events: 2,
      artifacts: 1,
      approvals: 1,
      assistants: 2,
      documents: 1,
      chunks: 1,
      memories: 2,
      playbooks: 1,
      policies: 1,
      mcp_connectors: 1,
      github_installations: 1,
      api_tokens: 1,
      webhook_endpoints: 1,
      webhook_deliveries: 1,
      idempotency_keys: 1,
      workspace_settings: 1,
      audit_log: 1,
      members: 4,
    });

    const [credential] = await db
      .insert(modelCredentials)
      .values({
        workspaceId: a.workspace.id,
        providerId: "anthropic",
        label: "Main",
        ciphertext: "sealed",
        fieldNames: ["apiKey"],
        keyTail: "AbCd",
      })
      .returning();
    await db.insert(modelRoleAssignments).values({
      workspaceId: a.workspace.id,
      role: "planner",
      position: 0,
      credentialId: credential?.id ?? "",
      model: "m",
    });
    await db.insert(modelSettings).values({ workspaceId: a.workspace.id });
    await db.insert(modelSpend).values({ workspaceId: a.workspace.id, month: "2026-11-01" });
    await db.insert(customAgents).values({
      workspaceId: a.workspace.id,
      slug: "erased",
      spec: { slug: "erased" },
      specHash: "e".repeat(64),
    });
    const [grant] = await db
      .insert(oauthGrants)
      .values({
        workspaceId: a.workspace.id,
        createdBy: ids.ownerA,
        clientId: "https://client.example/oauth.json",
        clientName: "Client",
        redirectUri: "https://client.example/callback",
        resource: "https://delegate.example/api/mcp",
        scopes: ["missions:run"],
      })
      .returning({ id: oauthGrants.id });
    await db.insert(oauthCodes).values({
      workspaceId: a.workspace.id,
      createdBy: ids.ownerA,
      grantId: grant?.id ?? "",
      codeSha256: "c".repeat(64),
      codeChallenge: "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
      expiresAt: new Date(Date.now() + 60_000),
    });
    await db.insert(buildBatchItems).values({
      workspaceId: a.workspace.id,
      batchRunId: a.run.id,
      itemKey: "opportunity-o1",
      position: 1,
    });
    await db.insert(buildSources).values({
      workspaceId: a.workspace.id,
      sourceRunId: a.run.id,
      sourceKey: "opportunity-o1",
      runId: "cccccccc-cccc-4ccc-8ccc-000000000001",
      projectId: "cccccccc-cccc-4ccc-8ccc-000000000002",
      templateId: "vite-react",
    });

    const result = await erase(ids.ownerA, a.workspace.id);
    expect(result.counts).toEqual({
      runs: 2,
      events: 2,
      artifacts: 1,
      approvals: 1,
      assistants: 2,
      documents: 1,
      memories: 2,
      playbooks: 1,
      policies: 1,
      connectors: 1,
      githubInstallations: 1,
      apiTokens: 1,
      webhookEndpoints: 1,
      webhookDeliveries: 1,
      idempotencyKeys: 1,
      settings: 1,
      studioProjects: 0,
      studioVersions: 0,
      studioBlobs: 0,
      studioPublications: 0,
      studioReports: 0,
      studioAiKeys: 0,
      studioCodeProjects: 0,
      studioCodeVersions: 0,
      studioCodeBuilds: 0,
      studioEmbeds: 0,
      studioEmbedSnapshots: 0,
      modelCredentials: 1,
      modelRoleAssignments: 1,
      modelSettings: 1,
      modelSpend: 1,
      modelSpendRuns: 0,
      customAgents: 1,
      oauthGrants: 1,
      oauthCodes: 1,
      studioAttachments: 0,
      hostingConnections: 0,
      studioDeployTargets: 0,
      studioDeploys: 0,
      studioPreviews: 0,
      hostedApps: 0,
      hostedAppDeploys: 0,
      hostedAppReports: 0,
      buildBatchItems: 1,
      buildSources: 1,
      auditEntries: 1,
    });

    const after = await tally(a.workspace.id);
    for (const table of [...ERASED_DIRECTLY, ...ERASED_BY_CASCADE])
      expect(after[table], table).toBe(table === "audit_log" ? 1 : 0);
    expect(after.members).toBe(4);

    const [workspace] = await db
      .select({ id: workspaces.id })
      .from(workspaces)
      .where(eq(workspaces.id, a.workspace.id));
    expect(workspace?.id).toBe(a.workspace.id);
    const [org] = await db.select({ id: orgs.id }).from(orgs).where(eq(orgs.id, a.org.id));
    expect(org?.id).toBe(a.org.id);

    const receipts = await db
      .select()
      .from(auditLog)
      .where(eq(auditLog.workspaceId, a.workspace.id));
    expect(receipts).toHaveLength(1);
    expect(receipts[0]).toMatchObject({
      id: result.receipt,
      action: "workspace.data_deleted",
      actorType: "user",
      actorId: ids.ownerA,
      target: `workspace:${a.workspace.id}`,
      details: { counts: result.counts },
    });

    expect(await tally(b.workspace.id)).toEqual(otherBefore);
    expect(await tally(agentWorkspace.workspace.id)).toEqual(agentBefore);
    const house = await db
      .select({ id: playbooks.id })
      .from(playbooks)
      .where(isNull(playbooks.workspaceId));
    expect(house).toHaveLength(1);
  });

  it("erases a workspace that built code and published a page", async () => {
    const owner = (await seedUser(db, "ownerC")).id;
    const other = (await seedUser(db, "ownerD")).id;
    const c = await seedWorkspaceContent(db, "c", owner);
    const d = await seedWorkspaceContent(db, "d", other);
    await seedMember(db, c.workspace.id, owner, "owner");
    await seedMember(db, d.workspace.id, other, "owner");

    async function seedBuilt(workspaceId: string, userId: string) {
      const run = async (mission: string) => {
        const [row] = await db
          .insert(runs)
          .values({ workspaceId, mission, input: {}, createdBy: userId })
          .returning({ id: runs.id });
        if (!row) throw new Error("run not created");
        return row.id;
      };
      const hash = "e".repeat(64);
      const content = "export const n = 1;\n";
      const fileHash = createHash("sha256").update(content).digest("hex");
      const sources = JSON.stringify([
        { path: "src/App.tsx", content, sha256: fileHash, bytes: content.length, source: "model" },
      ]);
      const sourceHash = createHash("sha256").update(`${fileHash}  src/App.tsx`).digest("hex");
      const codeProjectId = crypto.randomUUID();
      const codeVersionId = crypto.randomUUID();
      const projectId = crypto.randomUUID();
      const versionId = crypto.randomUUID();
      const linkId = crypto.randomUUID();
      const codeRun = await run("studio-code");
      const versionRun = await run("studio");
      const shipRun = await run("studio-ship");
      await db.execute(
        sql`insert into studio_code_projects (id, workspace_id, created_by, name, template_id)
            values (${codeProjectId}::uuid, ${workspaceId}::uuid, ${userId}::uuid, 'Todos', 'vite-react')`,
      );
      await db.execute(
        sql`insert into studio_code_versions
              (id, project_id, workspace_id, number, run_id, template_id, template_version, source_hash, status, sources, created_by)
            values (${codeVersionId}::uuid, ${codeProjectId}::uuid, ${workspaceId}::uuid, 0, ${codeRun}::uuid,
              'vite-react', '1.0.0', ${sourceHash}, 'verified', ${sources}::jsonb, ${userId}::uuid)`,
      );
      await db.execute(
        sql`insert into studio_code_builds (project_id, workspace_id, version_id, build_hash, files, bytes)
            values (${codeProjectId}::uuid, ${workspaceId}::uuid, ${codeVersionId}::uuid, ${hash}, '{}'::jsonb, 10)`,
      );
      await db.execute(
        sql`insert into studio_sandbox_cpu (workspace_id, subject, tier, reserved_ms)
            values (${workspaceId}::uuid, ${userId}::uuid, 'owner', 1000)`,
      );
      await db.execute(
        sql`insert into studio_projects (id, workspace_id, created_by, name, archetype)
            values (${projectId}::uuid, ${workspaceId}::uuid, ${userId}::uuid, 'Landing', 'landing')`,
      );
      await db.execute(
        sql`insert into studio_versions
              (id, project_id, workspace_id, number, run_id, label, spec, spec_hash, output_hash, kit_version, mode, status, blocks)
            values (${versionId}::uuid, ${projectId}::uuid, ${workspaceId}::uuid, 0, ${versionRun}::uuid, 'First',
              jsonb_build_object('projectId', ${projectId}::text), ${hash}, ${hash}, '0.0.1', 'fallback', 'checked', '{}'::jsonb)`,
      );
      await db.execute(
        sql`insert into studio_public_links
              (id, project_id, workspace_id, version_id, slug, spec_hash, output_hash, kit_version, run_id,
               scanner_version, guest_subject, address_hash, expires_at)
            values (${linkId}::uuid, ${projectId}::uuid, ${workspaceId}::uuid, ${versionId}::uuid,
              ${linkId.replaceAll("-", "").slice(0, 22)}, ${hash}, ${hash}, '0.0.1', ${shipRun}::uuid,
              '1.0.0', ${userId}::uuid, ${hash}, now() + interval '24 hours')`,
      );
      await db.execute(
        sql`insert into studio_public_reports (link_id, workspace_id, reporter_hash, reason)
            values (${linkId}::uuid, ${workspaceId}::uuid, ${hash}, 'other')`,
      );
    }

    await seedBuilt(c.workspace.id, owner);
    await seedBuilt(d.workspace.id, other);
    const codeAndPublic = WORKSPACE_TABLES.filter(([name]) =>
      /^studio_(code|public|sandbox)_/.test(name),
    );
    const kept = new Set<string>(KEPT);
    const otherBefore = await tally(d.workspace.id);
    const before = await tally(c.workspace.id);
    for (const [name] of codeAndPublic) expect(before[name], name).toBeGreaterThan(0);

    await erase(owner, c.workspace.id);

    const after = await tally(c.workspace.id);
    for (const [name] of codeAndPublic)
      expect(after[name], name).toBe(kept.has(name) ? before[name] : 0);
    expect(await tally(d.workspace.id)).toEqual(otherBefore);
  });

  it("keeps each deletion's receipt when it runs again on an empty workspace", async () => {
    const again = await erase(ids.ownerA, a.workspace.id);
    expect(Object.values(again.counts).every((value) => value === 0)).toBe(true);
    const receipts = await db
      .select({ id: auditLog.id })
      .from(auditLog)
      .where(eq(auditLog.workspaceId, a.workspace.id));
    expect(receipts).toHaveLength(2);
  });

  it("leaves the append-only guard armed after it returns", async () => {
    await expectDatabaseError(
      db.transaction(async (tx) => {
        await tx.execute(sql`select set_config('app.user_id', ${ids.ownerA}, true)`);
        await tx.execute(sql`select delete_workspace_data(${a.workspace.id}::uuid)`);
        await tx.execute(sql`delete from run_events where run_id = ${b.run.id}`);
      }),
      /run_events is append-only: DELETE is not allowed/,
    );
    await expectDatabaseError(
      db.transaction(async (tx) => {
        await tx.execute(sql`select set_config('app.user_id', ${ids.ownerA}, true)`);
        await tx.execute(sql`select delete_workspace_data(${a.workspace.id}::uuid)`);
        await tx.execute(sql`delete from audit_log where workspace_id = ${b.workspace.id}`);
      }),
      /audit_log is append-only: DELETE is not allowed/,
    );
  });
});
