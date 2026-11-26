import {
  type AiFeature,
  type Archetype,
  type Collection,
  type Dataset,
  type ProductBrief,
  type Slots,
} from "@delegate/studio";

import { type BriefWords } from "./defaults";

export interface PlannedPage {
  id: string;
  path: string;
  title: string;
  showInNav: boolean;
}

export interface PlannedBlock {
  pageId: string;
  type: string;
  id?: string;
  variant?: string;
  slots?: Slots;
  sample?: boolean;
}

export interface ArchetypePlan {
  pages: PlannedPage[];
  blocks: PlannedBlock[];
  collections?: Collection[];
  aiFeatures?: AiFeature[];
  assistant?: { enabled: boolean; greeting?: string };
}

export interface ArchetypeContext {
  archetype: Archetype;
  words: BriefWords;
  brief: ProductBrief;
  datasets: readonly Dataset[];
  noun: string;
}

export type ArchetypeBuilder = (ctx: ArchetypeContext) => ArchetypePlan;

export function page(id: string, path: string, title: string, showInNav = true): PlannedPage {
  return { id, path, title, showInNav };
}

export function wants(ctx: ArchetypeContext, ...kinds: string[]): boolean {
  return kinds.some((kind) => ctx.words.kinds.includes(kind as BriefWords["kinds"][number]));
}

export function formFor(ctx: ArchetypeContext): string {
  if (wants(ctx, "booking")) return "booking-form";
  if (wants(ctx, "signup") && !wants(ctx, "contact")) return "signup";
  return "contact-form";
}
