import { type Collection } from "@delegate/studio";

import { clip, sentenceCase } from "../words";
import { type ArchetypeBuilder, page } from "../plan";

function categoriesFor(text: string): string[] {
  if (/\b(caf[eé]s?|coffee|restaurants?|food|bars?|pubs?)\b/i.test(text))
    return ["Café", "Restaurant", "Bar", "Takeaway", "Other"];
  if (/\b(shops?|stores?|makers?|crafts?)\b/i.test(text))
    return ["Shop", "Maker", "Market", "Online", "Other"];
  if (/\b(tools?|apps?|software|resources?)\b/i.test(text))
    return ["Free", "Paid", "Open source", "Other"];
  if (/\b(clubs?|groups?|societ(?:y|ies)|events?)\b/i.test(text))
    return ["Sport", "Arts", "Social", "Learning", "Other"];
  return ["Services", "Shops", "Food and drink", "Community", "Other"];
}

export const directory: ArchetypeBuilder = (ctx) => {
  const categories = categoriesFor(ctx.words.text);
  const noun = sentenceCase(ctx.noun);
  const collection: Collection = {
    id: "listings",
    name: `${noun}s`.slice(0, 60),
    sample: true,
    fields: [
      { id: "name", label: "Name", type: "text", required: true },
      { id: "category", label: "Category", type: "select", options: categories, required: true },
      { id: "area", label: "Area", type: "text" },
      { id: "about", label: "About", type: "text" },
      { id: "contact", label: "Contact", type: "text" },
    ],
    seed: [
      {
        name: `A first ${noun.toLowerCase()}`,
        category: categories[0] ?? "Other",
        area: ctx.words.place ?? "Town centre",
        about: "One line about what makes it worth a visit.",
      },
      {
        name: `A second ${noun.toLowerCase()}`,
        category: categories[1] ?? "Other",
        area: ctx.words.place ?? "North side",
        about: "Another line, in the owner's words.",
      },
      {
        name: `A third ${noun.toLowerCase()}`,
        category: categories[2] ?? "Other",
        about: "Add opening times or how to get in touch.",
      },
    ],
  };
  return {
    pages: [page("home", "/", "Directory")],
    collections: [collection],
    blocks: [
      {
        pageId: "home",
        type: "hero",
        variant: "centered",
        slots: {
          headline: clip(ctx.words.name, 90),
          subline: clip(`${ctx.words.subject}.`, 260),
          ctaLabel: "Suggest a listing",
          ctaHref: "#suggest",
          motif: "grid",
        },
      },
      {
        pageId: "home",
        type: "directory-list",
        variant: "cards",
        slots: {
          heading: `All ${noun.toLowerCase()}s`.slice(0, 70),
          collection: "listings",
          titleField: "name",
          categoryField: "category",
          searchLabel: `Search ${noun.toLowerCase()}s`.slice(0, 40),
        },
      },
      {
        pageId: "home",
        type: "entry-form",
        id: "suggest",
        variant: "card",
        slots: {
          heading: "Suggest a listing",
          intro: "Add a place to this directory. It is saved in this browser.",
          collection: "listings",
          submitLabel: "Add listing",
        },
      },
    ],
  };
};
