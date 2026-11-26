import { type ArchetypeBuilder, formFor, page, type PlannedBlock, wants } from "../plan";

export const landing: ArchetypeBuilder = (ctx) => {
  const form = formFor(ctx);
  const blocks: PlannedBlock[] = [
    { pageId: "home", type: "hero", variant: "split" },
    { pageId: "home", type: "features", variant: "grid" },
  ];
  if (wants(ctx, "booking")) blocks.push({ pageId: "home", type: "steps", variant: "numbered" });
  if (wants(ctx, "pricing") || ctx.words.prices.length > 0)
    blocks.push({
      pageId: "home",
      type: "price-list",
      variant: "list",
      sample: ctx.words.prices.length === 0,
    });
  if (wants(ctx, "gallery"))
    blocks.push({ pageId: "home", type: "projects", variant: "cards", sample: true });
  if (wants(ctx, "testimonials"))
    blocks.push({ pageId: "home", type: "testimonials", variant: "cards", sample: true });
  if (wants(ctx, "team"))
    blocks.push({ pageId: "home", type: "team", variant: "grid", sample: true });
  if (wants(ctx, "about")) blocks.push({ pageId: "home", type: "text", variant: "split" });
  if (wants(ctx, "articles"))
    blocks.push({ pageId: "home", type: "articles", variant: "cards", sample: true });
  blocks.push({ pageId: "home", type: "faq", variant: "accordion" });
  blocks.push({
    pageId: "home",
    type: form,
    id: form === "signup" ? "signup" : "contact",
    variant: "split",
  });
  if (wants(ctx, "signup") && form !== "signup")
    blocks.push({ pageId: "home", type: "signup", variant: "inline" });
  return { pages: [page("home", "/", "Home")], blocks };
};
