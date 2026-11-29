import { createAppServicesStore, createDbProjectDataStore } from "@delegate/db/studio-data";
import {
  integrationEnvSpecs,
  type PlannedDataTable,
  type ProjectServicesPort,
  type ProvisionedTables,
} from "@delegate/studio";

import { isStudioEnabled } from "@/flags";

import type { AppDatabase } from "../../db";
import type { SecretBox } from "../../secrets";
import { projectEnv } from "./secrets";

export function projectServicesPort(
  app: AppDatabase,
  userId: string,
  box: SecretBox | null,
): ProjectServicesPort {
  const store = createDbProjectDataStore(app.db, { userId });
  return {
    async context(projectId) {
      const tables = (await store.listTables(projectId)) ?? [];
      const integrations = ((await store.listIntegrations(projectId)) ?? []).map((integration) => ({
        kind: integration.kind,
        envNames: integration.envNames,
      }));
      const buckets = isStudioEnabled(process.env, "appStorage")
        ? await createAppServicesStore(app.db, { userId }).listBuckets(projectId)
        : [];
      return {
        tables: tables.map((table) => ({
          name: table.name,
          columns: table.columns,
          ownedRows: table.ownedRows,
        })),
        buckets: buckets.map((bucket) => ({
          name: bucket.name,
          publicRead: bucket.publicRead,
          ownedFiles: bucket.ownedFiles,
        })),
        appUsers: isStudioEnabled(process.env, "appUsers"),
        integrations,
        envSpecs: integrationEnvSpecs(integrations),
      };
    },
    async provisionTables(
      projectId,
      planned: readonly PlannedDataTable[],
    ): Promise<ProvisionedTables> {
      const existing = new Set(
        ((await store.listTables(projectId)) ?? []).map((table) => table.name),
      );
      const outcome: ProvisionedTables = { created: [], existing: [], refused: [] };
      for (const table of planned) {
        if (existing.has(table.name)) {
          outcome.existing.push(table.name);
          continue;
        }
        const made = await store.createTable(projectId, {
          name: table.name,
          columns: table.columns.filter((column) => column.type !== "reference"),
        });
        if (made.ok) outcome.created.push(table.name);
        else outcome.refused.push({ name: table.name, reason: made.message });
      }
      for (const table of planned) {
        if (!outcome.created.includes(table.name)) continue;
        for (const column of table.columns) {
          if (column.type !== "reference") continue;
          const added = await store.addColumn(projectId, table.name, column);
          if (!added.ok)
            outcome.refused.push({ name: `${table.name}.${column.name}`, reason: added.message });
        }
      }
      return outcome;
    },
    env: (projectId) => projectEnv(projectId, { app, userId, box }),
  };
}
