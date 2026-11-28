#!/usr/bin/env node
// Operator takedown and restore for guests' public links (migration 0017, ADR 0026).
//
//   node scripts/studio-public-takedown.mjs takedown <slug> "<reason>"
//   node scripts/studio-public-takedown.mjs restore <slug>
//   node scripts/studio-public-takedown.mjs sweep
//
// Connects with DATABASE_URL_UNPOOLED (the Neon owner connection string; it is never printed)
// and calls the definer functions as delegate_definer, which owns them.
//
// One-line SQL alternatives for the Neon console (run as the owner):
//   SET ROLE delegate_definer; SELECT takedown_public_link('<slug>', '<reason>'); RESET ROLE;
//   SET ROLE delegate_definer; SELECT restore_public_link('<slug>'); RESET ROLE;
//   SET ROLE delegate_definer; SELECT * FROM run_public_link_sweep(); RESET ROLE;
// A takedown suspends the link and every other live link of the same guest; the project, its
// spec and that guest cannot publish again while it is suspended. Restore undoes a wrong one.
// Pages leave the CDN within 60 seconds.

import { createRequire } from "node:module";

const SLUG = /^[A-Za-z0-9_-]{22}$/;

export const USAGE = [
  "Usage:",
  '  node scripts/studio-public-takedown.mjs takedown <slug> "<reason>"',
  "  node scripts/studio-public-takedown.mjs restore <slug>",
  "  node scripts/studio-public-takedown.mjs sweep",
].join("\n");

export function parseArgs(argv) {
  const [action, slug, ...rest] = argv;
  if (action === "sweep" && slug === undefined) return { ok: true, action };
  if (action !== "takedown" && action !== "restore") return { ok: false, error: USAGE };
  if (slug === undefined || !SLUG.test(slug))
    return {
      ok: false,
      error: `The slug must be the 22 characters after /p/ in the link.\n${USAGE}`,
    };
  if (action === "restore") return { ok: true, action, slug };
  const reason = rest.join(" ").trim();
  if (reason === "") return { ok: false, error: `Give a short reason for the takedown.\n${USAGE}` };
  return { ok: true, action, slug, reason: reason.slice(0, 200) };
}

export function statementFor(command) {
  if (command.action === "takedown")
    return {
      text: "select takedown_public_link($1, $2) as done",
      params: [command.slug, command.reason],
    };
  if (command.action === "restore")
    return { text: "select restore_public_link($1) as done", params: [command.slug] };
  return { text: "select * from run_public_link_sweep()", params: [] };
}

export function describe(command, row) {
  if (command.action === "sweep")
    return `Expired ${String(row?.expired_links ?? 0)} links and deleted ${String(row?.deleted_links ?? 0)} older ones.`;
  const done = row?.done === true;
  if (command.action === "takedown")
    return done
      ? `Taken down: ${command.slug} and the same guest's other live links. Gone from the CDN within 60 seconds.`
      : `No live, removed or suspended link has the slug ${command.slug}.`;
  return done
    ? `Restored: ${command.slug} is live again until its original expiry, with its reports cleared.`
    : `No suspended, unexpired link has the slug ${command.slug}.`;
}

async function main() {
  const command = parseArgs(process.argv.slice(2));
  if (!command.ok) {
    console.error(command.error);
    process.exit(2);
  }
  const url = process.env.DATABASE_URL_UNPOOLED?.trim();
  if (url === undefined || url === "") {
    console.error(
      "Set DATABASE_URL_UNPOOLED to the Neon owner connection string, or use the SQL in this file's header in the Neon console.",
    );
    process.exit(2);
  }
  const require = createRequire(new URL("../packages/db/package.json", import.meta.url));
  const { neon } = await import(require.resolve("@neondatabase/serverless"));
  const sql = neon(url);
  const statement = statementFor(command);
  const [, rows] = await sql.transaction([
    sql.query("set local role delegate_definer"),
    sql.query(statement.text, statement.params),
  ]);
  console.log(describe(command, rows[0]));
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((error) => {
    console.error(
      `Failed: ${error instanceof Error ? error.message.split("\n")[0] : "unknown error"}`,
    );
    process.exit(1);
  });
}
