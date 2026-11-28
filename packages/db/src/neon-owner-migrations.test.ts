import { readFileSync } from "node:fs";
import { join } from "node:path";

import { PGlite } from "@electric-sql/pglite";
import { vector } from "@electric-sql/pglite-pgvector";
import { describe, expect, it } from "vitest";
import { z } from "zod";

import { migrationsFolder } from "./testing/pglite";

const Journal = z.object({ entries: z.array(z.object({ idx: z.number(), tag: z.string() })) });

async function applyAsNeonOwner(db: PGlite): Promise<string | null> {
  const journal = Journal.parse(
    JSON.parse(readFileSync(join(migrationsFolder, "meta/_journal.json"), "utf8")),
  );
  await db.exec("CREATE EXTENSION IF NOT EXISTS vector");
  await db.exec(
    "CREATE ROLE neon_owner LOGIN CREATEROLE NOSUPERUSER BYPASSRLS; ALTER SCHEMA public OWNER TO neon_owner; GRANT CREATE ON DATABASE postgres TO neon_owner",
  );
  await db.exec("SET SESSION AUTHORIZATION neon_owner");
  for (const entry of journal.entries) {
    const text = readFileSync(join(migrationsFolder, `${entry.tag}.sql`), "utf8");
    try {
      await db.transaction(async (tx) => {
        for (const statement of text.split("--> statement-breakpoint"))
          if (statement.trim() !== "") await tx.exec(statement);
      });
    } catch (error) {
      return `${entry.tag}: ${error instanceof Error ? error.message : String(error)}`;
    }
  }
  return null;
}

describe("migrations on Neon", () => {
  it(
    "apply in order as a database owner that is not a superuser",
    { timeout: 120_000 },
    async () => {
      const db = new PGlite({ extensions: { vector } });
      try {
        expect(await applyAsNeonOwner(db)).toBeNull();
        const owners = await db.query<{ name: string; owner: string }>(
          "select p.proname as name, r.rolname as owner from pg_proc p join pg_roles r on r.oid = p.proowner where p.proname in ('delete_workspace_data', 'create_guest_workspace', 'record_model_spend') order by 1",
        );
        expect(owners.rows).toEqual([
          { name: "create_guest_workspace", owner: "delegate_definer" },
          { name: "delete_workspace_data", owner: "delegate_definer" },
          { name: "record_model_spend", owner: "delegate_definer" },
        ]);
      } finally {
        await db.close();
      }
    },
  );
});
