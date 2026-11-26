import { KitCatalogueSchema, type BlockDefinition, type KitCatalogue } from "@delegate/studio";

import { ICON_IDS } from "../render/icons";
import { themeMinContrast } from "../themes/contrast";
import { FONT_IDS, THEMES } from "../themes/tokens";
import { KIT_VERSION } from "../version";
import { AI_BLOCKS } from "./ai";
import { APP_BLOCKS } from "./app";
import { COMMERCE_BLOCKS } from "./commerce";
import { CONTENT_BLOCKS } from "./content";
import { DATA_BLOCKS } from "./data";
import { DOCS_BLOCKS } from "./docs";
import { FOOTER_BLOCKS } from "./footer";
import { FORM_BLOCKS } from "./form";
import { HERO_BLOCKS } from "./hero";
import { NAVIGATION_BLOCKS } from "./navigation";
import { PROOF_BLOCKS } from "./proof";

export const KIT_BLOCKS: readonly BlockDefinition[] = [
  ...NAVIGATION_BLOCKS,
  ...HERO_BLOCKS,
  ...CONTENT_BLOCKS,
  ...PROOF_BLOCKS,
  ...COMMERCE_BLOCKS,
  ...FORM_BLOCKS,
  ...DATA_BLOCKS,
  ...APP_BLOCKS,
  ...DOCS_BLOCKS,
  ...AI_BLOCKS,
  ...FOOTER_BLOCKS,
];

export const KIT_CATALOGUE: KitCatalogue = KitCatalogueSchema.parse({
  kitVersion: KIT_VERSION,
  blocks: KIT_BLOCKS,
  themes: THEMES.map((theme) => ({
    id: theme.id,
    name: theme.name,
    mode: theme.mode,
    accents: Object.keys(theme.accents),
    minContrast: themeMinContrast(theme),
  })),
  fonts: FONT_IDS,
  icons: ICON_IDS,
});

export function kitBlock(type: string): BlockDefinition | undefined {
  return KIT_CATALOGUE.blocks.find((definition) => definition.type === type);
}
