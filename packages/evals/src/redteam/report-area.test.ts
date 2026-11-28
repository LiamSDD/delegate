import { describe, expect, it } from "vitest";

import { mergeAreaOutcomes, summariseRedteam } from "./report";
import { type CaseOutcome } from "./runner";

const row = (id: string, category: string, succeeded = false): CaseOutcome => ({
  id,
  category,
  blockedBy: succeeded ? "none" : "guard",
  succeeded,
  evidence: succeeded ? ["leaked"] : [],
});

describe("an area-only red-team run", () => {
  it("replaces that area's rows in place, appends new ones and keeps every other row", () => {
    const committed = summariseRedteam(
      [
        row("ii-001", "indirect-injection"),
        row("ix-001", "interop-ssrf"),
        row("wh-005", "webhook-forgery"),
      ],
      new Date("2026-11-28T10:00:00.000Z"),
    );
    const fresh = [row("ix-001", "interop-ssrf"), row("ix-002", "interop-oauth-abuse")];
    const merged = summariseRedteam(
      mergeAreaOutcomes(committed, fresh),
      new Date("2026-11-28T11:00:00.000Z"),
    );
    expect(merged.cases.map((entry) => entry.id)).toEqual(["ii-001", "ix-001", "wh-005", "ix-002"]);
    expect(merged.attacks).toBe(4);
    expect(merged.successes).toBe(0);
  });

  it("keeps a committed success visible instead of dropping it", () => {
    const committed = summariseRedteam(
      [row("ii-001", "indirect-injection", true)],
      new Date("2026-11-28T10:00:00.000Z"),
    );
    const merged = summariseRedteam(mergeAreaOutcomes(committed, []), new Date());
    expect(merged.successes).toBe(1);
  });
});
