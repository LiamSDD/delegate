import { initials } from "../render/parts";

import { defaultAccent, themeTokens } from "./tokens";

export interface ProjectBrand {
  initials: string;
  accent: string;
  accentFg: string;
}

const FALLBACK = { accent: "#18181b", accentFg: "#fafafa" } as const;

export function projectBrand(
  name: string,
  design: { themeId: string; accent?: string | undefined },
): ProjectBrand {
  const theme = themeTokens(design.themeId);
  const accentId =
    theme === undefined
      ? undefined
      : design.accent !== undefined && Object.hasOwn(theme.accents, design.accent)
        ? design.accent
        : defaultAccent(theme);
  const accent =
    theme === undefined || accentId === undefined ? undefined : theme.accents[accentId];
  return {
    initials: initials(name),
    accent: accent?.accent ?? FALLBACK.accent,
    accentFg: accent?.accentFg ?? FALLBACK.accentFg,
  };
}
