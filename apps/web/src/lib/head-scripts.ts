import { sidebarInitScript } from "./sidebar";
import { themeInitScript } from "./theme";

export const HEAD_INIT_SCRIPTS = {
  shell: themeInitScript + sidebarInitScript,
  theme: themeInitScript,
} as const;

export type HeadInitVariant = keyof typeof HEAD_INIT_SCRIPTS;
