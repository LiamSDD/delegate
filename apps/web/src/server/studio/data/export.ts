import type { AppServicesStore, ProjectDataStore } from "@delegate/db/studio-data";
import {
  PROJECT_DATA_LIMITS,
  type DataColumn,
  type DataRow,
  type DataValue,
} from "@delegate/studio";
import { Zip, ZipDeflate, ZipPassThrough } from "fflate";

import { isFormulaLike } from "../csv";

function csvCell(value: DataValue | undefined): string {
  if (value === null || value === undefined) return "";
  const text = typeof value === "object" ? JSON.stringify(value) : String(value);
  const safe = typeof value === "string" && isFormulaLike(text) ? `'${text}` : text;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export function rowsToCsv(columns: readonly DataColumn[], rows: readonly DataRow[]): string {
  const names = ["id", ...columns.map((column) => column.name), "created_at", "updated_at"];
  return (
    [names.join(","), ...rows.map((row) => names.map((name) => csvCell(row[name])).join(","))].join(
      "\r\n",
    ) + "\r\n"
  );
}

const encoder = new TextEncoder();

function csvField(value: string): string {
  const safe = isFormulaLike(value) ? `'${value}` : value;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export function usersCsv(
  users: readonly {
    id: string;
    email: string;
    createdAt: string;
    lastSignInAt: string | null;
    disabled: boolean;
  }[],
): string {
  const lines = ["id,email,created_at,last_sign_in_at,disabled"];
  for (const user of users)
    lines.push(
      [user.id, user.email, user.createdAt, user.lastSignInAt ?? "", String(user.disabled)]
        .map(csvField)
        .join(","),
    );
  return `${lines.join("\r\n")}\r\n`;
}

export function exportFileName(name: string): string {
  const clean = name.replace(/[^A-Za-z0-9._-]+/g, "_").replace(/^\.+/, "_");
  return clean === "" ? "file" : clean.slice(0, 120);
}

async function allRows(store: ProjectDataStore, projectId: string, table: string) {
  const rows: DataRow[] = [];
  for (let offset = 0; offset < PROJECT_DATA_LIMITS.rows; offset += PROJECT_DATA_LIMITS.pageMax) {
    const page = await store.listRows(projectId, table, {
      filters: [],
      sort: { column: "created_at", desc: false },
      limit: PROJECT_DATA_LIMITS.pageMax,
      offset,
    });
    if (!page.ok) throw new Error(page.message);
    rows.push(...page.value.rows);
    if (page.value.rows.length < PROJECT_DATA_LIMITS.pageMax) break;
  }
  return rows;
}

export function projectExport(
  store: ProjectDataStore,
  services: AppServicesStore,
  projectId: string,
  options: { users: boolean; files: boolean },
): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({
    async start(controller) {
      const zip = new Zip((error, chunk, final) => {
        if (error !== null) {
          controller.error(error);
          return;
        }
        controller.enqueue(chunk);
        if (final) controller.close();
      });
      const text = (name: string, body: string) => {
        const entry = new ZipDeflate(name, { level: 6 });
        zip.add(entry);
        entry.push(encoder.encode(body), true);
      };
      try {
        const tables = (await store.listTables(projectId)) ?? [];
        text(
          "schema.json",
          `${JSON.stringify(
            tables.map((table) => ({
              name: table.name,
              columns: table.columns,
              publicRead: table.publicRead,
              publicInsert: table.publicInsert,
              ownedRows: table.ownedRows,
            })),
            null,
            2,
          )}\n`,
        );
        for (const table of tables)
          text(
            `tables/${table.name}.csv`,
            rowsToCsv(table.columns, await allRows(store, projectId, table.name)),
          );
        if (options.users)
          text(
            "app-users.csv",
            usersCsv(await services.listUsers(projectId, Number.MAX_SAFE_INTEGER)),
          );
        if (options.files)
          await services.exportFiles(projectId, (bucket, file) => {
            const entry = new ZipPassThrough(
              `storage/${bucket}/${file.id}-${exportFileName(file.name)}`,
            );
            zip.add(entry);
            entry.push(file.content, true);
          });
        text(
          "README.txt",
          [
            "Delegate project data export",
            "",
            "schema.json      the tables and their columns",
            "tables/*.csv     every row of each table",
            options.users ? "app-users.csv    app users, without password hashes" : "",
            options.files ? "storage/         every stored file, by bucket" : "",
            "",
          ]
            .filter((line, index, all) => line !== "" || index === 1 || index === all.length - 1)
            .join("\n"),
        );
        zip.end();
      } catch (error) {
        controller.error(error);
      }
    },
  });
}
