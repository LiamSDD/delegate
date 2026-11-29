import { describe, expect, it } from "vitest";

import { analyticsPath, beaconScript, BeaconSchema } from "./app-analytics";

describe("app analytics", () => {
  it("keeps only a clean path: no query, hash, host or control characters", () => {
    expect(analyticsPath("/pricing?ref=mail#top")).toBe("/pricing");
    expect(analyticsPath("https://evil.example/a/b/")).toBe("/a/b");
    expect(analyticsPath("//two//slashes")).toBe("/slashes");
    expect(analyticsPath("/")).toBe("/");
    expect(analyticsPath(`/${"x".repeat(300)}`)).toBe("/");
    expect(analyticsPath("/tab\there")).toBe("/tabhere");
  });

  it("writes a cookieless beacon that posts only to Delegate's endpoint", () => {
    const script = beaconScript("https://trydelegate.app/api/analytics/v1/p", "hosted");
    expect(script).toContain('"https://trydelegate.app/api/analytics/v1/p"');
    expect(script).toContain('credentials:"omit"');
    expect(script).not.toMatch(/document\.cookie|localStorage|sessionStorage/);
    expect(BeaconSchema.safeParse({ source: "hosted", path: "/" }).success).toBe(true);
    expect(BeaconSchema.safeParse({ source: "embed", path: "/" }).success).toBe(false);
  });
});
