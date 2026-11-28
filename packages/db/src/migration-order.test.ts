import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { readJournalEntries, unappliedBehind } from "./migration-order";
import { migrationsFolder } from "./testing/pglite";

const journal = [
  { tag: "0019_model_credentials", when: 1795696844152 },
  { tag: "0021_sibling_stream", when: 1795696844154 },
  { tag: "0026_open_access_retention", when: 1795696844159 },
];

describe("migration order guard", () => {
  it("lets a fresh database and an in-order upgrade through", () => {
    expect(unappliedBehind(journal, [])).toEqual([]);
    expect(unappliedBehind(journal, [1795696844152])).toEqual([]);
    expect(
      unappliedBehind(
        journal,
        journal.map((entry) => entry.when),
      ),
    ).toEqual([]);
  });

  it("names a migration merged after a newer one was applied, which drizzle would skip", () => {
    expect(unappliedBehind(journal, [1795696844152, 1795696844159])).toEqual([
      { tag: "0021_sibling_stream", when: 1795696844154 },
    ]);
  });

  it("reads the real journal in order", () => {
    const entries = readJournalEntries(migrationsFolder);
    expect(entries.map((entry) => entry.tag)).toContain("0026_open_access_retention");
    const whens = entries.map((entry) => entry.when);
    expect([...whens].sort((a, b) => a - b)).toEqual(whens);
    expect(
      unappliedBehind(
        entries,
        entries.map((entry) => entry.when),
      ),
    ).toEqual([]);
  });

  it("is checked by the Neon setup script before it migrates", () => {
    const script = readFileSync(
      join(fileURLToPath(new URL("..", import.meta.url)), "scripts", "neon-setup.mjs"),
      "utf8",
    );
    const guard = script.indexOf("unappliedBehind(");
    expect(guard).toBeGreaterThan(-1);
    expect(guard).toBeLessThan(script.indexOf("await migrate("));
  });
});
