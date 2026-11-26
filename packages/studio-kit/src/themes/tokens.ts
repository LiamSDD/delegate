export interface AccentTokens {
  accent: string;
  accentFg: string;
  accentSoft: string;
}

export interface ThemeTokens {
  id: string;
  name: string;
  mode: "light" | "dark";
  font: FontId;
  radius: "none" | "sm" | "md" | "lg";
  bg: string;
  surface: string;
  surface2: string;
  border: string;
  borderStrong: string;
  text: string;
  muted: string;
  note: string;
  noteBg: string;
  danger: string;
  success: string;
  accents: Readonly<Record<string, AccentTokens>>;
}

export const FONT_STACKS = {
  sans: {
    body: 'system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif',
    heading: 'system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif',
    headingWeight: "650",
    tracking: "-0.022em",
  },
  serif: {
    body: 'system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif',
    heading:
      '"Iowan Old Style", "Palatino Linotype", Palatino, "Book Antiqua", Georgia, ui-serif, serif',
    headingWeight: "600",
    tracking: "-0.012em",
  },
  humanist: {
    body: 'Seravek, "Gill Sans Nova", Ubuntu, Calibri, "DejaVu Sans", source-sans-pro, sans-serif',
    heading:
      'Seravek, "Gill Sans Nova", Ubuntu, Calibri, "DejaVu Sans", source-sans-pro, sans-serif',
    headingWeight: "650",
    tracking: "-0.015em",
  },
  rounded: {
    body: 'ui-rounded, "SF Pro Rounded", "Hiragino Maru Gothic ProN", Quicksand, Comfortaa, system-ui, sans-serif',
    heading:
      'ui-rounded, "SF Pro Rounded", "Hiragino Maru Gothic ProN", Quicksand, Comfortaa, system-ui, sans-serif',
    headingWeight: "700",
    tracking: "-0.015em",
  },
  mono: {
    body: 'system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif',
    heading: 'ui-monospace, "SF Mono", SFMono-Regular, "Cascadia Code", Menlo, Consolas, monospace',
    headingWeight: "600",
    tracking: "-0.03em",
  },
} as const;

export type FontId = keyof typeof FONT_STACKS;
export const FONT_IDS: readonly FontId[] = ["sans", "serif", "humanist", "rounded", "mono"];

export const CODE_STACK =
  'ui-monospace, "SF Mono", SFMono-Regular, "Cascadia Code", Menlo, Consolas, monospace';

export const THEMES: readonly ThemeTokens[] = [
  {
    id: "paper",
    name: "Paper",
    mode: "light",
    font: "humanist",
    radius: "md",
    bg: "#f8f6f1",
    surface: "#ffffff",
    surface2: "#efebe2",
    border: "#e2dcd0",
    borderStrong: "#c9c0ae",
    text: "#1d1b17",
    muted: "#5a554b",
    note: "#6a4800",
    noteBg: "#fbefd3",
    danger: "#a8231c",
    success: "#2f6b2a",
    accents: {
      ink: { accent: "#2145b0", accentFg: "#ffffff", accentSoft: "#e6ebf7" },
      moss: { accent: "#3b6a2d", accentFg: "#ffffff", accentSoft: "#e7efe1" },
      clay: { accent: "#9e3f1c", accentFg: "#ffffff", accentSoft: "#f5e6de" },
      harbor: { accent: "#0d636c", accentFg: "#ffffff", accentSoft: "#dfeff0" },
    },
  },
  {
    id: "studio",
    name: "Studio",
    mode: "light",
    font: "sans",
    radius: "md",
    bg: "#f6f7f9",
    surface: "#ffffff",
    surface2: "#eceff3",
    border: "#dde1e7",
    borderStrong: "#c3c9d2",
    text: "#13161b",
    muted: "#505865",
    note: "#6a4800",
    noteBg: "#fbefd3",
    danger: "#b3261e",
    success: "#1d6b3f",
    accents: {
      blue: { accent: "#2353cc", accentFg: "#ffffff", accentSoft: "#e6ecfa" },
      teal: { accent: "#0c6b6b", accentFg: "#ffffff", accentSoft: "#ddf0ef" },
      graphite: { accent: "#2c3340", accentFg: "#ffffff", accentSoft: "#e7e9ee" },
      orange: { accent: "#a9430b", accentFg: "#ffffff", accentSoft: "#f8e8dd" },
    },
  },
  {
    id: "linen",
    name: "Linen",
    mode: "light",
    font: "serif",
    radius: "sm",
    bg: "#faf6ee",
    surface: "#fffcf6",
    surface2: "#f1eadc",
    border: "#e5dccb",
    borderStrong: "#cdbfa6",
    text: "#29231a",
    muted: "#5f5545",
    note: "#6a4800",
    noteBg: "#f8ecd0",
    danger: "#a32a1e",
    success: "#3a6224",
    accents: {
      terracotta: { accent: "#a1402a", accentFg: "#ffffff", accentSoft: "#f6e5dc" },
      olive: { accent: "#566020", accentFg: "#ffffff", accentSoft: "#ecedd8" },
      navy: { accent: "#243f6c", accentFg: "#ffffff", accentSoft: "#e3e8f2" },
      rose: { accent: "#a02f4c", accentFg: "#ffffff", accentSoft: "#f7e3e8" },
    },
  },
  {
    id: "mono",
    name: "Mono",
    mode: "light",
    font: "mono",
    radius: "none",
    bg: "#ffffff",
    surface: "#ffffff",
    surface2: "#f1f1f1",
    border: "#dcdcdc",
    borderStrong: "#0a0a0a",
    text: "#0a0a0a",
    muted: "#4a4a4a",
    note: "#5c3d00",
    noteBg: "#fff1cc",
    danger: "#b0161c",
    success: "#1e6a32",
    accents: {
      black: { accent: "#111111", accentFg: "#ffffff", accentSoft: "#ececec" },
      red: { accent: "#c0161c", accentFg: "#ffffff", accentSoft: "#fbe5e5" },
      blue: { accent: "#0645ad", accentFg: "#ffffff", accentSoft: "#e4ecf9" },
    },
  },
  {
    id: "night",
    name: "Night",
    mode: "dark",
    font: "sans",
    radius: "md",
    bg: "#111214",
    surface: "#18191c",
    surface2: "#202226",
    border: "#2a2c31",
    borderStrong: "#3d4046",
    text: "#ecebe8",
    muted: "#a5a7ab",
    note: "#f0c76a",
    noteBg: "#2b2414",
    danger: "#ff8a80",
    success: "#71d39b",
    accents: {
      sand: { accent: "#e3bd6e", accentFg: "#1b1405", accentSoft: "#2b2517" },
      sky: { accent: "#82b2ff", accentFg: "#0a1426", accentSoft: "#182438" },
      mint: { accent: "#62d1a5", accentFg: "#05201a", accentSoft: "#13291f" },
    },
  },
  {
    id: "harbor",
    name: "Harbor",
    mode: "dark",
    font: "sans",
    radius: "lg",
    bg: "#0c1620",
    surface: "#111f2d",
    surface2: "#17293b",
    border: "#20354a",
    borderStrong: "#30506d",
    text: "#e7eef5",
    muted: "#9fb2c4",
    note: "#f2c96e",
    noteBg: "#2a2616",
    danger: "#ff9686",
    success: "#78d6a3",
    accents: {
      sea: { accent: "#5ccad8", accentFg: "#03191c", accentSoft: "#0f3039" },
      coral: { accent: "#ff9378", accentFg: "#2a0c04", accentSoft: "#33211f" },
      gold: { accent: "#f2c35a", accentFg: "#241803", accentSoft: "#2f2915" },
    },
  },
  {
    id: "forest",
    name: "Forest",
    mode: "dark",
    font: "humanist",
    radius: "md",
    bg: "#0f1612",
    surface: "#141d17",
    surface2: "#1b271f",
    border: "#25332a",
    borderStrong: "#39503f",
    text: "#e9efe9",
    muted: "#a4b5a8",
    note: "#f0c76a",
    noteBg: "#2b2614",
    danger: "#ff9a8a",
    success: "#8fd68a",
    accents: {
      fern: { accent: "#93d38c", accentFg: "#0b1f0b", accentSoft: "#1a2e1b" },
      amber: { accent: "#f1b54d", accentFg: "#241603", accentSoft: "#2f2514" },
      birch: { accent: "#e8e0cf", accentFg: "#1a1710", accentSoft: "#2a2822" },
    },
  },
];

export function themeTokens(id: string): ThemeTokens | undefined {
  return THEMES.find((theme) => theme.id === id);
}

export function defaultAccent(theme: ThemeTokens): string {
  return Object.keys(theme.accents)[0] ?? "";
}
