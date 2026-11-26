import { type ThemeTokens } from "./tokens";

function channel(value: number): number {
  const scaled = value / 255;
  return scaled <= 0.04045 ? scaled / 12.92 : ((scaled + 0.055) / 1.055) ** 2.4;
}

export function relativeLuminance(hex: string): number {
  const match = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
  if (match === null) throw new Error(`Not a colour: ${hex}`);
  const [r, g, b] = [match[1], match[2], match[3]].map((part) =>
    channel(parseInt(part ?? "0", 16)),
  );
  return 0.2126 * (r ?? 0) + 0.7152 * (g ?? 0) + 0.0722 * (b ?? 0);
}

export function contrastRatio(a: string, b: string): number {
  const first = relativeLuminance(a);
  const second = relativeLuminance(b);
  const light = Math.max(first, second);
  const dark = Math.min(first, second);
  return (light + 0.05) / (dark + 0.05);
}

export interface ContrastPair {
  label: string;
  foreground: string;
  background: string;
  ratio: number;
}

export function themeContrastPairs(theme: ThemeTokens): ContrastPair[] {
  const pairs: ContrastPair[] = [];
  const add = (label: string, foreground: string, background: string) =>
    pairs.push({ label, foreground, background, ratio: contrastRatio(foreground, background) });
  const surfaces = { bg: theme.bg, surface: theme.surface, surface2: theme.surface2 };
  for (const [name, background] of Object.entries(surfaces)) {
    add(`text on ${name}`, theme.text, background);
    add(`muted on ${name}`, theme.muted, background);
    add(`danger on ${name}`, theme.danger, background);
    add(`success on ${name}`, theme.success, background);
  }
  add("sample ribbon", theme.note, theme.noteBg);
  for (const [accentId, accent] of Object.entries(theme.accents)) {
    for (const [name, background] of Object.entries(surfaces))
      add(`${accentId} on ${name}`, accent.accent, background);
    add(`${accentId} button text`, accent.accentFg, accent.accent);
    add(`${accentId} on its tint`, accent.accent, accent.accentSoft);
    add(`text on ${accentId} tint`, theme.text, accent.accentSoft);
    add(`muted on ${accentId} tint`, theme.muted, accent.accentSoft);
  }
  return pairs;
}

export function themeMinContrast(theme: ThemeTokens): number {
  const lowest = Math.min(...themeContrastPairs(theme).map((pair) => pair.ratio));
  return Math.floor(lowest * 100) / 100;
}
