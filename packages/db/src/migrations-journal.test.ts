import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { createTestDb, migrationsFolder } from "./testing/pglite";

interface JournalEntry {
  tag: string;
  when: number;
}

function readJournal(): { entries: JournalEntry[] } {
  return JSON.parse(readFileSync(join(migrationsFolder, "meta/_journal.json"), "utf8")) as {
    entries: JournalEntry[];
  };
}

describe("migration journal", () => {
  it("journal lists 0016 and 0017 after 0013 with increasing when", () => {
    const entries = readJournal().entries;
    const tags = entries.map((e) => e.tag);
    const studio = tags.indexOf("0013_studio");
    expect(tags.slice(studio, studio + 3)).toEqual([
      "0013_studio",
      "0016_studio_code",
      "0017_studio_public",
    ]);
    const later = tags.slice(studio + 3);
    expect(later).toEqual([
      "0019_model_credentials",
      "0020_model_health",
      "0025_model_effort",
      "0026_open_access_retention",
      "0027_model_spend_run_owner",
      "0028_build_batches",
      "0029_studio_embeds",
      "0030_custom_agents",
      "0031_oauth",
      "0032_public_reader_login",
      "0033_agent_studio",
      "0034_agent_flows",
      "0036_project_deploys",
      "0037_studio_attachments",
      "0039_studio_settings",
      "0040_hosted_apps",
      "0041_project_data",
      "0042_project_app_services",
      "0043_api_token_lifetimes",
      "0044_studio_move_head",
      "0045_project_backend_controls",
    ]);
    const whens = entries.map((e) => e.when);
    expect([...whens].sort((a, b) => a - b)).toEqual(whens);
    expect(new Set(whens).size).toBe(whens.length);
  });

  it("journals every SQL file in the folder", () => {
    const files = readdirSync(migrationsFolder)
      .filter((f) => f.endsWith(".sql"))
      .map((f) => f.replace(/\.sql$/, ""));
    expect(
      readJournal()
        .entries.map((e) => e.tag)
        .sort(),
    ).toEqual(files.sort());
  });

  it("creates the code and public tables in a fresh test database", async () => {
    const { client } = await createTestDb();
    const { rows } = await client.query<{ name: string }>(
      "select table_name as name from information_schema.tables where table_name like 'studio_code_%' or table_name like 'studio_public_%'",
    );
    await client.close();
    expect(rows.map((r) => r.name)).toEqual(
      expect.arrayContaining([
        "studio_code_projects",
        "studio_code_versions",
        "studio_public_links",
      ]),
    );
  });
});
