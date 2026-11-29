import { createDbProjectDataStore, type DataResult } from "@delegate/db/studio-data";
import { parseDataQuery } from "@delegate/studio";
import { z } from "zod";

import type { AppDatabase } from "../db";
import { emitDataChange as emitProjectDataChange, onDataChange } from "../studio/data/events";
import { registerProjectDataPort } from "./data";
import { emitDataChange as fireDataWorkflows } from "./triggers";

const holder = globalThis as typeof globalThis & { __delegateFlowsDataBridge?: boolean };

const RowIdSchema = z.object({ id: z.uuid() });
const UpdateSchema = RowIdSchema.extend({ row: z.record(z.string(), z.unknown()) });
const InsertSchema = z.union([
  z.object({ rows: z.array(z.record(z.string(), z.unknown())).min(1).max(100) }),
  z.record(z.string(), z.unknown()),
]);
const QuerySchema = z
  .record(z.string(), z.union([z.string(), z.number(), z.boolean()]))
  .default({});

function valueOf<T>(result: DataResult<T>): T {
  if (result.ok) return result.value;
  throw new Error(result.message);
}

export function connectFlowsToProjectData(app: () => Promise<AppDatabase>): void {
  if (holder.__delegateFlowsDataBridge === true) return;
  holder.__delegateFlowsDataBridge = true;
  onDataChange((change) =>
    fireDataWorkflows(change.projectId, change.table, change.op, change.row).then(() => undefined),
  );
  registerProjectDataPort({
    async run(tenant, request) {
      const store = createDbProjectDataStore((await app()).db, { userId: tenant.userId });
      const { projectId, table } = request;
      if (request.action === "query") {
        const stored = await store.table(projectId, table);
        const params = new URLSearchParams(
          Object.entries(QuerySchema.parse(request.payload ?? {})).map(([key, value]) => [
            key,
            String(value),
          ]),
        );
        const query = parseDataQuery(stored.columns, params);
        if (!query.ok) throw new Error(`The query is not valid: ${query.issues.join("; ")}`);
        return valueOf(await store.listRows(projectId, table, query.query));
      }
      if (request.action === "insert") {
        const body = InsertSchema.parse(request.payload);
        const rows = "rows" in body && Array.isArray(body.rows) ? body.rows : [body];
        const inserted = valueOf(await store.insertRows(projectId, table, rows));
        for (const row of inserted.rows)
          await emitProjectDataChange(projectId, table, "insert", row);
        return { rows: inserted.rows };
      }
      if (request.action === "update") {
        const body = UpdateSchema.parse(request.payload);
        const updated = valueOf(await store.updateRow(projectId, table, body.id, body.row));
        await emitProjectDataChange(projectId, table, "update", updated.row);
        return { row: updated.row };
      }
      const body = RowIdSchema.parse(request.payload);
      const deleted = valueOf(await store.deleteRow(projectId, table, body.id));
      await emitProjectDataChange(projectId, table, "delete", deleted.row);
      return { row: deleted.row };
    },
  });
}
