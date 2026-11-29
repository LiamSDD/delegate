import { join } from "node:path";

import { PGlite } from "@electric-sql/pglite";
import { neon } from "@neondatabase/serverless";
import { drizzle as drizzleNeon } from "drizzle-orm/neon-http";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { drizzle as drizzlePglite } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";

import { databaseUrl, isPreview } from "../lib/env";
import * as schema from "./schema";
import { SEED_EMAIL, SEED_ITEMS, SEED_USER } from "./seed";

export type Database = PgDatabase<PgQueryResultHKT, typeof schema>;

let current: Promise<Database> | null = null;

async function previewDatabase(): Promise<Database> {
  const preview = drizzlePglite({ client: new PGlite(), schema });
  await migrate(preview, { migrationsFolder: join(process.cwd(), "db", "migrations") });
  const [user] = await preview
    .insert(schema.users)
    .values({ id: `${SEED_USER}-user`, name: "Seed user", email: SEED_EMAIL })
    .onConflictDoNothing()
    .returning({ id: schema.users.id });
  await preview
    .insert(schema.items)
    .values(SEED_ITEMS.map((item) => ({ ...item, ownerId: user?.id ?? null })));
  return preview;
}

export const NO_DATABASE_URL =
  "DATABASE_URL is not set. This app keeps its records in the project database through lib/delegate-data.ts; set DATABASE_URL only to use a Postgres database of your own.";

export function db(): Promise<Database> {
  if (current !== null) return current;
  const url = databaseUrl();
  if (url === null) return Promise.reject(new Error(NO_DATABASE_URL));
  current = isPreview(url)
    ? previewDatabase()
    : Promise.resolve(drizzleNeon({ client: neon(url), schema }));
  return current;
}
