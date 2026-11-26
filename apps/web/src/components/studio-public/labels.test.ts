import { PUBLIC_SCAN_RULES } from "@delegate/studio";
import { describe, expect, it } from "vitest";

import { expiryLabel, RULE_LABELS } from "./labels";

describe("public link labels", () => {
  it("names every scan rule in plain words", () => {
    for (const rule of PUBLIC_SCAN_RULES) expect(RULE_LABELS[rule].length).toBeGreaterThan(10);
  });

  it("counts down to the deletion", () => {
    const now = Date.parse("2026-11-26T10:00:00Z");
    expect(expiryLabel("2026-11-29T10:00:00Z", now)).toBe("Deleted in 72 h 0 min");
    expect(expiryLabel("2026-11-26T10:05:30Z", now)).toBe("Deleted in 5 min");
    expect(expiryLabel("2026-11-26T09:00:00Z", now)).toBe("Expired");
  });
});
