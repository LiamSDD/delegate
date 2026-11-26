import { type Collection, type Dataset } from "@delegate/studio";

import { clip } from "../words";
import { type ArchetypeBuilder, type ArchetypeContext, page, type PlannedBlock } from "../plan";

const RATE = /\b(rate|ratio|percent|share|score|average|avg|price|margin|conversion|rating)\b/i;

export function datasetBlocks(dataset: Dataset, pageId: string, prefix: string): PlannedBlock[] {
  const numbers = dataset.columns.filter((column) => column.type === "number");
  const date = dataset.columns.find((column) => column.type === "date");
  const text = dataset.columns.find((column) => column.type === "text");
  const blocks: PlannedBlock[] = [];
  const measure = numbers[0];
  blocks.push({
    pageId,
    type: "kpis",
    id: `${prefix}kpis`,
    variant: "cards",
    slots: {
      dataset: dataset.id,
      items: [
        ...numbers.slice(0, 3).map((column) => ({
          label:
            `${RATE.test(column.label) ? "Average" : "Total"} ${column.label.toLowerCase()}`.slice(
              0,
              60,
            ),
          field: column.id,
          aggregate: RATE.test(column.label) ? "avg" : "sum",
          format: RATE.test(column.label) ? "decimal" : "number",
        })),
        { label: "Rows", field: dataset.columns[0]?.id ?? "", aggregate: "count" },
      ],
    },
  });
  if (text !== undefined)
    blocks.push({
      pageId,
      type: "chart",
      id: `${prefix}by-${text.id.toLowerCase().slice(0, 20)}`,
      variant: "bar",
      slots: {
        heading:
          measure === undefined
            ? `Rows by ${text.label.toLowerCase()}`
            : `${measure.label} by ${text.label.toLowerCase()}`.slice(0, 80),
        dataset: dataset.id,
        x: text.id,
        ...(measure === undefined
          ? { aggregate: "count" }
          : { y: measure.id, aggregate: RATE.test(measure.label) ? "avg" : "sum" }),
        limit: 12,
      },
    });
  if (date !== undefined)
    blocks.push({
      pageId,
      type: "chart",
      id: `${prefix}over-time`,
      variant: "line",
      slots: {
        heading:
          measure === undefined ? "Rows over time" : `${measure.label} over time`.slice(0, 80),
        dataset: dataset.id,
        x: date.id,
        ...(measure === undefined
          ? { aggregate: "count" }
          : { y: measure.id, aggregate: RATE.test(measure.label) ? "avg" : "sum" }),
        limit: 36,
      },
    });
  if (text === undefined && date === undefined && dataset.columns[0] !== undefined)
    blocks.push({
      pageId,
      type: "chart",
      id: `${prefix}chart`,
      variant: "hbar",
      slots: {
        heading: dataset.name,
        dataset: dataset.id,
        x: dataset.columns[0].id,
        aggregate: "count",
        limit: 12,
      },
    });
  blocks.push({
    pageId,
    type: "data-table",
    id: `${prefix}rows`,
    variant: "striped",
    slots: {
      heading: `All rows of ${dataset.name}`.slice(0, 80),
      dataset: dataset.id,
      rowLimit: 25,
    },
  });
  return blocks;
}

function sampleCollection(): Collection {
  return {
    id: "entries",
    name: "Entries",
    sample: true,
    fields: [
      { id: "month", label: "Month", type: "date", required: true },
      {
        id: "category",
        label: "Category",
        type: "select",
        options: ["North", "South", "Online"],
        required: true,
      },
      { id: "amount", label: "Amount", type: "number", required: true },
    ],
    seed: [
      { month: "2026-07-01", category: "North", amount: 1200 },
      { month: "2026-08-01", category: "South", amount: 950 },
      { month: "2026-09-01", category: "Online", amount: 1430 },
      { month: "2026-10-01", category: "North", amount: 1310 },
    ],
  };
}

export const dashboard: ArchetypeBuilder = (ctx: ArchetypeContext) => {
  const header: PlannedBlock = {
    pageId: "home",
    type: "page-header",
    variant: "plain",
    slots: {
      eyebrow: "Dashboard",
      title: clip(ctx.words.name, 80),
      intro: clip(`${ctx.words.subject}.`, 320),
    },
  };
  if (ctx.datasets.length > 0) {
    const blocks: PlannedBlock[] = [header];
    ctx.datasets.forEach((dataset, index) =>
      blocks.push(...datasetBlocks(dataset, "home", index === 0 ? "" : `d${String(index + 1)}-`)),
    );
    return { pages: [page("home", "/", "Dashboard")], blocks };
  }
  return {
    pages: [page("home", "/", "Dashboard")],
    collections: [sampleCollection()],
    blocks: [
      header,
      {
        pageId: "home",
        type: "callout",
        variant: "note",
        slots: {
          title: "Bring your own data",
          body: "Upload a CSV in Studio and the charts and tables are drawn from your rows. Until then this page shows a few example rows you can edit.",
        },
      },
      {
        pageId: "home",
        type: "summary",
        variant: "cards",
        slots: {
          collection: "entries",
          items: [
            { label: "Total amount", expression: "sum(amount)" },
            { label: "Average amount", expression: "round(avg(amount))" },
            { label: "Entries", expression: "count()" },
          ],
        },
      },
      {
        pageId: "home",
        type: "records",
        variant: "table",
        slots: { heading: "Entries", collection: "entries" },
      },
    ],
  };
};
