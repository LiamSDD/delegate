import { readFileSync } from "node:fs";
import { join } from "node:path";

export interface JournalEntry {
  tag: string;
  when: number;
}

export function readJournalEntries(migrationsFolder: string): JournalEntry[] {
  const parsed: unknown = JSON.parse(
    readFileSync(join(migrationsFolder, "meta", "_journal.json"), "utf8"),
  );
  const entries =
    typeof parsed === "object" && parsed !== null && "entries" in parsed ? parsed.entries : null;
  if (!Array.isArray(entries)) throw new Error("The migration journal has no entries list");
  return entries.map((entry: unknown) => {
    if (
      typeof entry !== "object" ||
      entry === null ||
      !("tag" in entry) ||
      !("when" in entry) ||
      typeof entry.tag !== "string" ||
      typeof entry.when !== "number"
    )
      throw new Error("A migration journal entry has no tag or when");
    return { tag: entry.tag, when: entry.when };
  });
}

export function unappliedBehind(
  journal: readonly JournalEntry[],
  applied: readonly number[],
): JournalEntry[] {
  if (applied.length === 0) return [];
  const newest = Math.max(...applied);
  const done = new Set(applied);
  return journal.filter((entry) => entry.when < newest && !done.has(entry.when));
}
