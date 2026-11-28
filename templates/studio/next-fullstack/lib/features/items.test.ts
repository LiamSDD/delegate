import { describe, expect, it } from "vitest";

import { itemSummary, newestFirst } from "./items";

describe("items", () => {
  it("summarises a list of items", () => {
    expect(itemSummary([])).toBe("No items yet");
    expect(itemSummary([{ id: "a", title: "A", body: "" }])).toBe("1 item");
  });

  it("sorts newest first without changing the input", () => {
    const old = { createdAt: new Date("2026-01-01") };
    const fresh = { createdAt: new Date("2026-02-01") };
    const list = [old, fresh];
    expect(newestFirst(list)).toEqual([fresh, old]);
    expect(list).toEqual([old, fresh]);
  });
});
