import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { afterAll, beforeAll, describe as suite, expect, it } from "vitest";

import { describe, parseArgs, statementFor } from "./studio-takedown.mjs";

const SLUG = "AbCdEfGhIjKlMnOpQrStUv";
const OTHER = "ZyXwVuTsRqPoNmLkJiHgFe";
const MIGRATIONS = fileURLToPath(new URL("../packages/db/migrations", import.meta.url));
const require = createRequire(new URL("../packages/db/package.json", import.meta.url));

suite("studio takedown script", () => {
  it("parses a takedown, a takedown that keeps the author, and a restore; refuses anything else", () => {
    expect(parseArgs([SLUG, "phishing", "lure"])).toEqual({
      ok: true,
      action: "takedown",
      slug: SLUG,
      reason: "phishing lure",
      denyAuthor: true,
    });
    expect(parseArgs([SLUG, "mistake", "--keep-author"])).toMatchObject({ denyAuthor: false });
    expect(parseArgs(["--restore", SLUG])).toEqual({
      ok: true,
      action: "restore",
      slug: SLUG,
      allowAuthor: false,
    });
    expect(parseArgs(["--restore", SLUG, "--allow-author"])).toMatchObject({ allowAuthor: true });
    for (const bad of [
      [SLUG],
      ["'; drop table runs; --", "x"],
      [SLUG, "x", "--allow-author"],
      ["--restore", SLUG, "--keep-author"],
      ["--delete", SLUG],
      [],
    ])
      expect(parseArgs(bad).ok, bad.join(" ")).toBe(false);
  });

  it("calls only the definer functions, with parameters", () => {
    expect(statementFor({ action: "takedown", slug: SLUG, reason: "r", denyAuthor: true })).toEqual(
      {
        text: "select takedown_studio_publication($1, $2, $3) as done",
        params: [SLUG, "r", true],
      },
    );
    expect(statementFor({ action: "restore", slug: SLUG, allowAuthor: false })).toEqual({
      text: "select restore_studio_publication($1, $2) as done",
      params: [SLUG, false],
    });
  });

  it("reports the outcome in plain words", () => {
    expect(
      describe({ action: "takedown", slug: SLUG, denyAuthor: true }, { done: true }),
    ).toContain("can no longer publish");
    expect(
      describe({ action: "restore", slug: SLUG, allowAuthor: false }, { done: false }),
    ).toContain("No suspended");
  });

  it("documents the one-line SQL alternatives", () => {
    const source = readFileSync(new URL("./studio-takedown.mjs", import.meta.url), "utf8");
    expect(source).toContain("SELECT takedown_studio_publication('<slug>', '<reason>', true)");
    expect(source).toContain("SELECT restore_studio_publication('<slug>', false)");
  });
});

suite("studio takedown script against the real functions", () => {
  let db;

  beforeAll(async () => {
    const { PGlite } = await import(require.resolve("@electric-sql/pglite"));
    const { vector } = await import(require.resolve("@electric-sql/pglite-pgvector"));
    db = new PGlite({ extensions: { vector } });
    const journal = JSON.parse(
      readFileSync(path.join(MIGRATIONS, "meta", "_journal.json"), "utf8"),
    );
    for (const entry of [...journal.entries].sort((a, b) => a.idx - b.idx))
      for (const statement of readFileSync(path.join(MIGRATIONS, `${entry.tag}.sql`), "utf8").split(
        "--> statement-breakpoint",
      ))
        if (statement.trim() !== "") await db.exec(statement);
  }, 120_000);

  afterAll(async () => {
    await db?.close();
  });

  async function seed() {
    const guest = (await db.query("select user_id, workspace_id from create_guest_workspace()"))
      .rows[0];
    const workspace = guest.workspace_id;
    await db.query("select set_config('app.user_id', $1, false)", [guest.user_id]);
    const project = (
      await db.query(
        "insert into studio_projects (workspace_id, name, archetype) values ($1, 'Paws', 'landing') returning id",
        [workspace],
      )
    ).rows[0].id;
    const run = async (mission) =>
      (
        await db.query(
          "insert into runs (workspace_id, mission, input) values ($1, $2, '{}'::jsonb) returning id",
          [workspace, mission],
        )
      ).rows[0].id;
    const build = await run("studio");
    const version = (
      await db.query(
        `insert into studio_versions (project_id, workspace_id, number, run_id, label, spec, spec_hash, output_hash, kit_version, mode, status, blocks)
         values ($1, $2, 0, $3, 'v1', '{"name":"Paws"}'::jsonb, $4, $5, '1.0.0', 'fallback', 'checked', '{"total":0,"model":0,"default":0,"user":0,"sample":0}'::jsonb)
         returning id`,
        [project, workspace, build, "a".repeat(64), "b".repeat(64)],
      )
    ).rows[0].id;
    for (const slug of [SLUG, OTHER])
      await db.query(
        `insert into studio_publications (project_id, workspace_id, version_id, slug, spec_hash, output_hash, kit_version, run_id, github_user_id, github_login, expires_at)
         values ($1, $2, $3, $4, $5, $6, '1.0.0', $7, 4242, 'octocat', now() + interval '3 days')`,
        [
          project,
          workspace,
          version,
          slug,
          "a".repeat(64),
          "b".repeat(64),
          await run("studio-ship"),
        ],
      );
  }

  async function asDefiner(command) {
    const statement = statementFor(command);
    return db.transaction(async (tx) => {
      await tx.query("set local role delegate_definer");
      return (await tx.query(statement.text, statement.params)).rows[0];
    });
  }

  const status = async (slug) =>
    (await db.query("select status from studio_publications where slug = $1", [slug])).rows[0]
      ?.status;
  const denied = async () =>
    (
      await db.query(
        "select count(*)::int as n from studio_denied_identities where github_user_id = 4242",
      )
    ).rows[0].n;

  it("takes a link down, denies its author and suspends their other links; restore undoes it on request", async () => {
    await seed();
    const takedown = parseArgs([SLUG, "Phishing lure"]);
    expect(describe(takedown, await asDefiner(takedown))).toContain("Taken down");
    expect(await status(SLUG)).toBe("suspended");
    expect(await status(OTHER)).toBe("suspended");
    expect(await denied()).toBe(1);

    const restore = parseArgs(["--restore", SLUG]);
    expect(await asDefiner(restore)).toEqual({ done: true });
    expect(await status(SLUG)).toBe("live");
    expect(await denied()).toBe(1);

    const lift = parseArgs(["--restore", OTHER, "--allow-author"]);
    expect(describe(lift, await asDefiner(lift))).toContain("may publish again");
    expect(await status(OTHER)).toBe("live");
    expect(await denied()).toBe(0);

    expect(await asDefiner(parseArgs(["--restore", SLUG]))).toEqual({ done: false });
  });
});
