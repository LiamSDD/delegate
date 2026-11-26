import { APPS, block, COLLECTION_SCENARIOS, slot } from "./define";
import { NUMBER_FORMATS } from "./data";

const appCommon = {
  family: "app" as const,
  archetypes: [...APPS],
  interactive: true,
  mayBeSample: false,
  scenarios: COLLECTION_SCENARIOS,
};

export const records = block({
  ...appCommon,
  type: "records",
  title: "Records",
  description:
    "Every row of a collection as a table or cards, with add, edit, delete and search. Rows stay in the visitor's browser.",
  variants: ["table", "cards"],
  slots: [
    slot.text("heading", "Heading", 70),
    slot.longtext("intro", "Introduction", 260, { required: false }),
    slot.collection(),
    slot.text("addLabel", "Add button label", 32, { required: false, fallback: "Add" }),
    slot.text("emptyText", "Text when there are no rows", 140, {
      required: false,
      fallback: "Nothing here yet. Add the first one.",
    }),
  ],
  satisfies: ["tracker", "data-table", "search"],
});

export const board = block({
  ...appCommon,
  type: "board",
  title: "Board",
  description: "Rows of a collection as cards in columns, one column per choice of a field.",
  variants: ["columns"],
  slots: [
    slot.text("heading", "Heading", 70),
    slot.longtext("intro", "Introduction", 260, { required: false }),
    slot.collection(),
    slot.field("groupBy", "Column field (a choice field)"),
    slot.field("titleField", "Card title field"),
  ],
  satisfies: ["board", "tracker"],
  maxPerPage: 1,
});

export const calendar = block({
  ...appCommon,
  type: "calendar",
  title: "Calendar",
  description: "Rows of a collection on a month calendar or an agenda, by a date field.",
  variants: ["month", "agenda"],
  slots: [
    slot.text("heading", "Heading", 70),
    slot.longtext("intro", "Introduction", 260, { required: false }),
    slot.collection(),
    slot.field("dateField", "Date field"),
    slot.field("titleField", "Title field"),
  ],
  satisfies: ["calendar"],
  maxPerPage: 1,
});

export const checklist = block({
  ...appCommon,
  type: "checklist",
  title: "Checklist",
  description: "Rows of a collection with a tick box, and how many are done.",
  variants: ["list", "compact"],
  slots: [
    slot.text("heading", "Heading", 70),
    slot.longtext("intro", "Introduction", 260, { required: false }),
    slot.collection(),
    slot.field("titleField", "Title field"),
    slot.field("doneField", "Done field (a yes or no field)"),
  ],
  satisfies: ["tracker"],
});

export const entryForm = block({
  ...appCommon,
  type: "entry-form",
  title: "Entry form",
  description:
    "A form that adds a row to a collection, with every field of the collection. Entries stay in the visitor's browser.",
  variants: ["stacked", "card"],
  slots: [
    slot.text("heading", "Heading", 70),
    slot.longtext("intro", "Introduction", 260, { required: false }),
    slot.collection(),
    slot.text("submitLabel", "Button label", 32, { fallback: "Save" }),
    slot.text("successText", "Text after saving", 140, {
      required: false,
      fallback: "Saved in this browser.",
    }),
  ],
  satisfies: ["tracker", "signup"],
  maxPerPage: 2,
});

export const summary = block({
  ...appCommon,
  type: "summary",
  title: "Summary",
  description: "Up to four figures computed over a collection, such as a total or a count.",
  variants: ["row", "cards"],
  slots: [
    slot.text("heading", "Heading", 70, { required: false }),
    slot.collection(),
    slot.list(
      "items",
      "Figures",
      [1, 4],
      [
        slot.text("label", "Label", 60, { by: "code" }),
        slot.text("expression", "Formula", 200, { by: "code" }),
        slot.choice("format", "Format", NUMBER_FORMATS, { by: "code", required: false }),
      ],
      { by: "code" },
    ),
  ],
  satisfies: ["tracker", "chart"],
  maxPerPage: 2,
});

export const directoryList = block({
  ...appCommon,
  type: "directory-list",
  title: "Directory",
  description: "Rows of a collection as searchable cards with a filter by category.",
  variants: ["cards", "list"],
  slots: [
    slot.text("heading", "Heading", 70),
    slot.longtext("intro", "Introduction", 260, { required: false }),
    slot.collection(),
    slot.field("titleField", "Title field"),
    slot.field("categoryField", "Category field", { required: false }),
    slot.text("searchLabel", "Search label", 40, { required: false, fallback: "Search" }),
  ],
  satisfies: ["search", "data-table"],
});

export const APP_BLOCKS = [records, board, calendar, checklist, entryForm, summary, directoryList];
