import { describe, expect, it } from "vitest";

import { KIT_CATALOGUE } from "../catalogue";
import { contrastRatio, themeContrastPairs, themeMinContrast } from "./contrast";
import { kitStylesheet } from "./stylesheet";
import { THEMES } from "./tokens";

function hue(hex: string): { hue: number; saturation: number } {
  const [r, g, b] = [1, 3, 5].map((start) => parseInt(hex.slice(start, start + 2), 16) / 255) as [
    number,
    number,
    number,
  ];
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const delta = max - min;
  if (delta === 0) return { hue: 0, saturation: 0 };
  const raw =
    max === r ? ((g - b) / delta) % 6 : max === g ? (b - r) / delta + 2 : (r - g) / delta + 4;
  return { hue: (raw * 60 + 360) % 360, saturation: delta / (1 - Math.abs(max + min - 1)) };
}

describe("themes", () => {
  it("has at least six themes, light and dark", () => {
    expect(THEMES.length).toBeGreaterThanOrEqual(6);
    expect(THEMES.some((theme) => theme.mode === "light")).toBe(true);
    expect(THEMES.some((theme) => theme.mode === "dark")).toBe(true);
  });

  it("computes the WCAG ratio the standard way", () => {
    expect(contrastRatio("#000000", "#ffffff")).toBeCloseTo(21, 5);
    expect(contrastRatio("#777777", "#ffffff")).toBeCloseTo(4.48, 2);
  });

  for (const theme of THEMES)
    it(`${theme.id}: every text and surface pair reaches 4.5:1`, () => {
      const failing = themeContrastPairs(theme).filter((pair) => pair.ratio < 4.5);
      expect(failing.map((pair) => `${pair.label} ${pair.ratio.toFixed(2)}`)).toEqual([]);
      const declared = KIT_CATALOGUE.themes.find((candidate) => candidate.id === theme.id);
      expect(declared?.minContrast).toBe(themeMinContrast(theme));
      expect(declared?.accents).toEqual(Object.keys(theme.accents));
    });

  it("uses no purple accents", () => {
    for (const theme of THEMES)
      for (const [id, accent] of Object.entries(theme.accents)) {
        const { hue: angle, saturation } = hue(accent.accent);
        expect(saturation < 0.2 || angle < 255 || angle > 315, `${theme.id}/${id}`).toBe(true);
      }
  });

  it("writes one stylesheet with no gradient, no remote URL, no font file and no import", () => {
    for (const theme of THEMES)
      for (const accent of Object.keys(theme.accents)) {
        const css = kitStylesheet({ themeId: theme.id, accent });
        expect(css).toContain(`--k-accent: ${theme.accents[accent]?.accent ?? ""};`);
        expect(css).not.toMatch(/gradient|url\(|@import|@font-face|expression\(|javascript:/i);
      }
  });

  it("falls back to the theme's own accent when the spec names none", () => {
    const css = kitStylesheet({ themeId: "night" });
    expect(css).toContain("--k-accent: #e3bd6e;");
    expect(
      kitStylesheet({ themeId: "paper", radius: "none", density: "airy", font: "serif" }),
    ).toContain("--k-radius: 0px;");
  });
});
