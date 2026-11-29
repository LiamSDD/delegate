#!/usr/bin/env node
// Owner takedown and restore for hosted apps on Delegate's hosting account (migration 0040, ADR 0033).
//
//   node scripts/hosted-app-takedown.mjs takedown <app-id> "<reason>"
//   node scripts/hosted-app-takedown.mjs restore <app-id>
//
// The app id is the uuid in the app's report link: https://trydelegate.app/hosted/<app-id>/report.
// Connects with DATABASE_URL_UNPOOLED (the Neon owner connection string; never printed) and calls
// the definer functions as delegate_definer. With DELEGATE_HOSTING_TOKEN (and DELEGATE_HOSTING_TEAM_ID
// for a team) in the environment it also removes the app's production aliases on Vercel (takedown)
// or attaches dlg-<name>.vercel.app again (restore). The token is never printed.
//
// One-line SQL alternative for the Neon console (run as the owner):
//   SET ROLE delegate_definer; SELECT * FROM takedown_hosted_app('<app-id>', '<reason>'); RESET ROLE;
//   SET ROLE delegate_definer; SELECT * FROM restore_hosted_app('<app-id>'); RESET ROLE;
// The SQL only changes Delegate's record. Then remove the alias in the hosting account:
// Vercel dashboard -> the dlg-<name> project -> Settings -> Domains -> remove each domain.
// A suspended app is not redeployed, cannot be unhosted by its author, and the same project,
// author and network address cannot host again until it is restored.

import { createRequire } from "node:module";

const APP_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const API = "https://api.vercel.com";

export const USAGE = [
  "Usage:",
  '  node scripts/hosted-app-takedown.mjs takedown <app-id> "<reason>"',
  "  node scripts/hosted-app-takedown.mjs restore <app-id>",
].join("\n");

export function parseArgs(argv) {
  const [action, appId, ...rest] = argv;
  if (action !== "takedown" && action !== "restore") return { ok: false, error: USAGE };
  if (appId === undefined || !APP_ID.test(appId.toLowerCase()))
    return {
      ok: false,
      error: `The app id must be the uuid in the app's report link (/hosted/<app-id>/report).\n${USAGE}`,
    };
  if (action === "restore") return { ok: true, action, appId: appId.toLowerCase() };
  const reason = rest.join(" ").trim();
  if (reason === "") return { ok: false, error: `Give a short reason for the takedown.\n${USAGE}` };
  return { ok: true, action, appId: appId.toLowerCase(), reason: reason.slice(0, 200) };
}

export function statementFor(command) {
  if (command.action === "takedown")
    return {
      text: "select * from takedown_hosted_app($1::uuid, $2)",
      params: [command.appId, command.reason],
    };
  return { text: "select * from restore_hosted_app($1::uuid)", params: [command.appId] };
}

function apiUrl(path, teamId) {
  const url = new URL(path, API);
  if (teamId) url.searchParams.set("teamId", teamId);
  return url;
}

async function vercel(method, path, { token, teamId }, body) {
  const response = await fetch(apiUrl(path, teamId), {
    method,
    redirect: "manual",
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/json",
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  if (!response.ok && response.status !== 404)
    throw new Error(`Vercel answered ${String(response.status)} to ${method} ${path}`);
  return response.status === 204 || response.status === 404 ? null : response.json();
}

export async function applyOnVercel(command, row, credentials) {
  const projectId = row?.vercel_project_id;
  if (projectId === null || projectId === undefined) return "no Vercel project is linked";
  const project = encodeURIComponent(projectId);
  if (command.action === "takedown") {
    const listed = await vercel("GET", `/v9/projects/${project}/domains`, credentials);
    const names = (listed?.domains ?? []).map((domain) => String(domain.name));
    for (const name of names)
      await vercel(
        "DELETE",
        `/v9/projects/${project}/domains/${encodeURIComponent(name)}`,
        credentials,
      );
    return `removed ${String(names.length)} alias${names.length === 1 ? "" : "es"} on Vercel`;
  }
  await vercel("POST", `/v10/projects/${project}/domains`, credentials, {
    name: `${String(row.name)}.vercel.app`,
  });
  return `attached ${String(row.name)}.vercel.app again`;
}

export function describe(command, row, vercelNote) {
  const done = row?.done === true;
  if (command.action === "takedown")
    return done
      ? `Suspended ${String(row.name)}; ${vercelNote}.`
      : `No hosted app with the id ${command.appId} can be taken down (unknown or claimed).`;
  return done
    ? `Restored ${String(row.name)} with its reports cleared; ${vercelNote}.`
    : `No suspended hosted app has the id ${command.appId}.`;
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
  const row = rows[0];
  const token = process.env.DELEGATE_HOSTING_TOKEN?.trim() ?? "";
  let note =
    "set DELEGATE_HOSTING_TOKEN to change the aliases on Vercel too, or do it in the dashboard";
  if (row?.done === true && token !== "")
    note = await applyOnVercel(command, row, {
      token,
      teamId: process.env.DELEGATE_HOSTING_TEAM_ID?.trim() ?? "",
    });
  console.log(describe(command, row, note));
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((error) => {
    console.error(
      `Failed: ${error instanceof Error ? error.message.split("\n")[0] : "unknown error"}`,
    );
    process.exit(1);
  });
}
