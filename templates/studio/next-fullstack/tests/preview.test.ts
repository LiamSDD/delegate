import { describe, expect, it } from "vitest";

import { SEED_EMAIL, seedPassword } from "../db/seed";
import { isPreview, PREVIEW_PREFIX } from "../lib/env";

describe("preview settings", () => {
  it("treats only values with the preview prefix as preview values", () => {
    expect(isPreview(`${PREVIEW_PREFIX}database_url-abc`)).toBe(true);
    expect(isPreview("postgres://example")).toBe(false);
    expect(isPreview(undefined)).toBe(false);
  });

  it("derives the seeded user's password from the preview secret", () => {
    expect(SEED_EMAIL).toBe("seed@example.test");
    expect(seedPassword("one")).toBe(seedPassword("one"));
    expect(seedPassword("one")).not.toBe(seedPassword("two"));
    expect(seedPassword("one")).toHaveLength(24);
  });
});
