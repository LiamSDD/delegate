import { afterEach, describe, expect, it, vi } from "vitest";

import { SEED_EMAIL, seedPassword } from "../db/seed";
import { databaseUrl, isPreview, PREVIEW_PREFIX, stripeEnv } from "../lib/env";
import { createCheckout } from "../lib/stripe";

afterEach(() => {
  vi.unstubAllEnvs();
});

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

describe("optional services", () => {
  it("needs no database of its own and no Stripe account to run", async () => {
    vi.stubEnv("DATABASE_URL", "");
    vi.stubEnv("STRIPE_SECRET_KEY", "");
    expect(databaseUrl()).toBeNull();
    expect(stripeEnv().secretKey).toBeNull();
    const checkout = await createCheckout({
      origin: "https://app.example",
      name: "Pro plan",
      amountCents: 1500,
    });
    expect(checkout.status).toBe("unavailable");
  });
});
