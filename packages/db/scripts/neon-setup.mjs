import { randomBytes } from "node:crypto";
import { writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { Pool } from "@neondatabase/serverless";
import { drizzle } from "drizzle-orm/neon-serverless";
import { migrate } from "drizzle-orm/neon-serverless/migrator";

import { readJournalEntries, unappliedBehind } from "../src/migration-order.ts";

const ownerUrl = process.env.DATABASE_URL_UNPOOLED ?? "";
if (ownerUrl === "") {
  console.error("DATABASE_URL_UNPOOLED is empty. Run: sh scripts/neon-setup.sh");
  process.exit(1);
}

let parsed;
try {
  parsed = new URL(ownerUrl);
} catch {
  console.error("That does not look like a postgres:// connection string.");
  process.exit(1);
}
if (!/^postgres(ql)?:$/.test(parsed.protocol)) {
  console.error("The connection string must start with postgres:// or postgresql://");
  process.exit(1);
}

const migrationsFolder = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "migrations",
);
const pool = new Pool({ connectionString: ownerUrl });

try {
  const recorded = await pool.query(
    "select to_regclass('drizzle.__drizzle_migrations') is not null as present",
  );
  const applied =
    recorded.rows[0]?.present === true
      ? (await pool.query("select created_at from drizzle.__drizzle_migrations")).rows.map((row) =>
          Number(row.created_at),
        )
      : [];
  const skipped = unappliedBehind(readJournalEntries(migrationsFolder), applied);
  if (skipped.length > 0) {
    throw new Error(
      `Migrations older than the newest one already applied would be skipped silently: ${skipped
        .map((entry) => entry.tag)
        .join(
          ", ",
        )}. Apply them by hand in journal order, record them in drizzle.__drizzle_migrations, then run this again.`,
    );
  }
  process.stdout.write("Running migrations…\n");
  await migrate(drizzle({ client: pool }), { migrationsFolder });
  if (process.env.DELEGATE_MIGRATE_ONLY === "1") {
    process.stdout.write("Migrations applied. Vercel variables unchanged.\n");
    process.exit(0);
  }

  const password = randomBytes(24).toString("hex");
  await pool.query(`ALTER ROLE delegate_app_login PASSWORD '${password}'`);

  const check = await pool.query(
    "select rolbypassrls, rolsuper from pg_roles where rolname = 'delegate_app_login'",
  );
  const row = check.rows[0];
  if (row === undefined || row.rolbypassrls || row.rolsuper) {
    throw new Error("delegate_app_login is missing or bypasses row-level security");
  }

  const host = parsed.hostname.includes("-pooler.")
    ? parsed.hostname
    : parsed.hostname.replace(/^([^.]+)\./, "$1-pooler.");
  const appUrl = new URL(ownerUrl);
  appUrl.username = "delegate_app_login";
  appUrl.password = password;
  appUrl.hostname = host;
  appUrl.searchParams.delete("channel_binding");
  appUrl.searchParams.set("sslmode", "require");

  const outFile = process.env.DELEGATE_ENV_OUT ?? "";
  if (outFile === "") throw new Error("DELEGATE_ENV_OUT is empty");
  const lines = [
    `DATABASE_URL=${appUrl.toString()}`,
    `DELEGATE_SESSION_SECRET=${randomBytes(32).toString("hex")}`,
  ];
  writeFileSync(outFile, `${lines.join("\n")}\n`, { mode: 0o600 });
  process.stdout.write("Database ready.\n");
} catch (error) {
  const cause = error instanceof Error && error.cause instanceof Error ? error.cause.message : "";
  const message =
    error instanceof Error
      ? error.message.split("\n").slice(0, 2).join(" ").slice(0, 300)
      : String(error);
  console.error(`\nSetup failed: ${message}${cause === "" ? "" : `\nPostgres said: ${cause}`}`);
  process.exitCode = 1;
} finally {
  await pool.end();
}
