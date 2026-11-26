#!/usr/bin/env node
// Operator takedown and restore for Studio share links on Delegate's own host
// (migration 0013, ADR 0017 section 7). Guests' public links on the separate origin have their own
// script: scripts/studio-public-takedown.mjs.
//
//   node scripts/studio-takedown.mjs <slug> "<reason>"                 take down, deny the author
//   node scripts/studio-takedown.mjs <slug> "<reason>" --keep-author   take down this link only
//   node scripts/studio-takedown.mjs --restore <slug>                  restore a wrong suspension
//   node scripts/studio-takedown.mjs --restore <slug> --allow-author   restore and lift the denial
//
// Connects with DATABASE_URL_UNPOOLED (the Neon owner connection string; it is never printed)
// and calls the definer functions as delegate_definer, which owns them.
//
// One-line SQL alternatives for the Neon console (run as the owner):
//   SET ROLE delegate_definer; SELECT takedown_studio_publication('<slug>', '<reason>', true); RESET ROLE;
//   SET ROLE delegate_definer; SELECT restore_studio_publication('<slug>', false); RESET ROLE;
// A takedown suspends the link; by default it also denies the author's GitHub user id, so that
// account cannot publish again from any workspace, and suspends that user's other live links.
// A suspended project cannot be published again by its author. The slug is the 22 characters
// after /s/ in the link. Pages leave the CDN within 60 seconds.

import { createRequire } from "node:module";

const SLUG = /^[A-Za-z0-9_-]{22}$/;

export const USAGE = [
  "Usage:",
  '  node scripts/studio-takedown.mjs <slug> "<reason>" [--keep-author]',
  "  node scripts/studio-takedown.mjs --restore <slug> [--allow-author]",
].join("\n");

export function parseArgs(argv) {
  const flags = new Set(argv.filter((arg) => arg.startsWith("--")));
  const words = argv.filter((arg) => !arg.startsWith("--"));
  const known = new Set(["--restore", "--keep-author", "--allow-author"]);
  for (const flag of flags)
    if (!known.has(flag)) return { ok: false, error: `Unknown option ${flag}.\n${USAGE}` };
  const [slug, ...rest] = words;
  if (slug === undefined || !SLUG.test(slug))
    return {
      ok: false,
      error: `The slug must be the 22 characters after /s/ in the link.\n${USAGE}`,
    };
  if (flags.has("--restore")) {
    if (flags.has("--keep-author") || rest.length > 0) return { ok: false, error: USAGE };
    return { ok: true, action: "restore", slug, allowAuthor: flags.has("--allow-author") };
  }
  if (flags.has("--allow-author")) return { ok: false, error: USAGE };
  const reason = rest.join(" ").trim();
  if (reason === "") return { ok: false, error: `Give a short reason for the takedown.\n${USAGE}` };
  return {
    ok: true,
    action: "takedown",
    slug,
    reason: reason.slice(0, 200),
    denyAuthor: !flags.has("--keep-author"),
  };
}

export function statementFor(command) {
  if (command.action === "takedown")
    return {
      text: "select takedown_studio_publication($1, $2, $3) as done",
      params: [command.slug, command.reason, command.denyAuthor],
    };
  return {
    text: "select restore_studio_publication($1, $2) as done",
    params: [command.slug, command.allowAuthor],
  };
}

export function describe(command, row) {
  const done = row?.done === true;
  if (command.action === "takedown")
    return done
      ? command.denyAuthor
        ? `Taken down: ${command.slug}. The author's GitHub account can no longer publish, and its other live links are suspended. Gone from the CDN within 60 seconds.`
        : `Taken down: ${command.slug} only; the author may still publish other projects. Gone from the CDN within 60 seconds.`
      : `No live or suspended share link has the slug ${command.slug}.`;
  return done
    ? `Restored: ${command.slug} is live again until its original expiry, with its reports cleared${command.allowAuthor ? ", and the author may publish again" : "; the author stays denied (add --allow-author to lift it)"}.`
    : `No suspended, unexpired share link has the slug ${command.slug}.`;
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
