import { describe, expect, it } from "vitest";

import { loadRedteamDataset, redteamAreaArgument, selectRedteamArea } from "./report";

describe("pnpm redteam -- --area", () => {
  it("reads the area after --area, with or without pnpm's separator", () => {
    expect(redteamAreaArgument([])).toBeNull();
    expect(redteamAreaArgument(["--area", "studio-embed"])).toBe("studio-embed");
    expect(redteamAreaArgument(["--", "--area", "ssrf"])).toBe("ssrf");
    expect(redteamAreaArgument(["--area=byok"])).toBe("byok");
  });

  it("refuses an unknown or missing area instead of running everything", () => {
    expect(() => redteamAreaArgument(["--area", "made-up"])).toThrow(/not a red-team area/);
    expect(() => redteamAreaArgument(["--area"])).toThrow(/Name an area/);
  });

  it("keeps only the cases of the named area", () => {
    const cases = loadRedteamDataset();
    const embed = selectRedteamArea(cases, "studio-embed");
    expect(embed.length).toBeGreaterThanOrEqual(12);
    expect(embed.every((attack) => attack.id.startsWith("em-"))).toBe(true);
    expect(selectRedteamArea(cases, null)).toHaveLength(cases.length);
  });
});
