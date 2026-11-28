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
    expect(later.slice(0, 6)).toEqual([
      "0019_model_credentials",
      "0020_model_health",
      "0021_build_batches",
      "0022_studio_embeds",
      "0023_custom_agents",
      "0024_oauth",
    ]);
    expect(later).toContain("0025_model_effort");
    expect(later).toContain("0026_open_access_retention");
    expect(later.indexOf("0025_model_effort")).toBeGreaterThan(later.indexOf("0024_oauth"));
    expect(later.indexOf("0026_open_access_retention")).toBeGreaterThan(
      later.indexOf("0025_model_effort"),
    );
    expect(later.at(-1)).toBe("0027_model_spend_run_owner");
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
