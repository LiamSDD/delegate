import { describe, expect, it } from "vitest";

import { navItems } from "./nav";
import { NAV_ITEMS } from "./site";

describe("navItems", () => {
  it("is exactly the existing navigation while Studio is off", () => {
    expect(navItems({ studio: false })).toEqual(
      NAV_ITEMS.map(({ href, label }) => ({ href, label })),
    );
  });

  it("puts Studio first and Runs second when it is on, and nothing else changes", () => {
    const items = navItems({ studio: true });
    expect(items.map((item) => item.href)).toEqual([
      "/studio",
      ...NAV_ITEMS.map((item) => item.href),
    ]);
    expect(items.slice(0, 2).map((item) => item.label)).toEqual(["Studio", "Runs"]);
  });
});
