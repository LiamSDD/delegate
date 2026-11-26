import { ALL, block, slot } from "./define";

export const AGGREGATES = ["sum", "avg", "count", "min", "max"];
export const NUMBER_FORMATS = ["number", "decimal", "percent"];

export const chart = block({
  type: "chart",
  family: "data",
  title: "Chart",
  description:
    "A bar or line chart drawn from a dataset's rows when the site is compiled. Values come from the data, never from a model.",
  variants: ["bar", "hbar", "line"],
  slots: [
    slot.text("heading", "Heading", 80),
    slot.longtext("caption", "Caption", 240, { required: false }),
    slot.dataset(),
    slot.field("x", "Group by column"),
    slot.field("y", "Value column", { required: false }),
    slot.choice("aggregate", "How values combine", AGGREGATES, {
      required: false,
      by: "code",
      fallback: "sum",
    }),
    slot.number("limit", "Most bars or points", 3, 60, { required: false, fallback: 12 }),
  ],
  satisfies: ["chart"],
  archetypes: ALL,
  interactive: false,
  mayBeSample: false,
});

export const dataTable = block({
  type: "data-table",
  family: "data",
  title: "Data table",
  description: "The rows of a dataset as a sortable, searchable table.",
  variants: ["striped", "compact"],
  slots: [
    slot.text("heading", "Heading", 80),
    slot.longtext("caption", "Caption", 240, { required: false }),
    slot.dataset(),
    slot.number("rowLimit", "Rows shown", 5, 100, { required: false, fallback: 25 }),
  ],
  satisfies: ["data-table", "search"],
  archetypes: ALL,
  interactive: true,
  mayBeSample: false,
});

export const kpis = block({
  type: "kpis",
  family: "data",
  title: "Key figures",
  description: "Up to four totals or averages computed from a dataset when the site is compiled.",
  variants: ["row", "cards"],
  slots: [
    slot.text("heading", "Heading", 80, { required: false }),
    slot.dataset(),
    slot.list(
      "items",
      "Figures",
      [1, 4],
      [
        slot.text("label", "Label", 60, { by: "code", required: false }),
        slot.field("field", "Column"),
        slot.choice("aggregate", "How values combine", AGGREGATES, { by: "code" }),
        slot.choice("format", "Format", NUMBER_FORMATS, { by: "code", required: false }),
      ],
      { by: "code" },
    ),
  ],
  satisfies: ["chart"],
  archetypes: ALL,
  interactive: false,
  mayBeSample: false,
  maxPerPage: 2,
});

export const DATA_BLOCKS = [chart, dataTable, kpis];
