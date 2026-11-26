import { STUDIO_LIMITS, type DatasetTable, type SpecOp } from "@delegate/studio";
import { sha256Hex } from "@delegate/studio/node";
import { sampleSpec } from "@delegate/studio/testing";

import {
  build,
  compile,
  datasetTable,
  injectIntoMain,
  renderTable,
  type Compiled,
} from "./fixtures";

const WORDS = [
  "Leeds",
  "Roundhay",
  "Headingley",
  "Chapel",
  "Meanwood",
  "Kirkstall",
  "Otley",
  "Ilkley",
];

function table(seed: number): DatasetTable {
  const rows: (string | number)[][] = [];
  for (let row = 0; row < STUDIO_LIMITS.datasetRows; row += 1)
    rows.push([
      `2026-${String((row % 12) + 1).padStart(2, "0")}-${String((row % 28) + 1).padStart(2, "0")}`,
      WORDS[(row + seed) % WORDS.length] ?? "Leeds",
      (row * 7 + seed) % 97,
      (row * 13 + seed) % 61,
      `Walk ${String(row)}`,
      row % 2 === 0 ? "solo" : "group",
    ]);
  return datasetTable(
    [
      { id: "date", label: "Date", type: "date" },
      { id: "area", label: "Area", type: "text" },
      { id: "minutes", label: "Minutes", type: "number" },
      { id: "dogs", label: "Dogs", type: "number" },
      { id: "walk", label: "Walk", type: "text" },
      { id: "kind", label: "Kind", type: "text" },
    ],
    rows,
  );
}

export function largestProject(): Compiled {
  const tables = [table(1), table(2)];
  const shas = tables.map((entry) => sha256Hex(JSON.stringify(entry)));
  const ops: SpecOp[] = [
    { op: "set_meta", name: "Leeds dog walking dashboard", archetype: "dashboard" },
    {
      op: "set_collection",
      collection: {
        id: "bookings",
        name: "Bookings",
        fields: [
          { id: "dog", label: "Dog", type: "text", required: true },
          { id: "minutes", label: "Minutes", type: "number" },
          { id: "paid", label: "Paid", type: "boolean" },
          { id: "total", label: "Bookings so far", type: "number", computed: "count()" },
        ],
        seed: Array.from({ length: STUDIO_LIMITS.collectionSeedRows }, (_, index) => ({
          dog: `Dog ${String(index)}`,
          minutes: 30 + (index % 4) * 15,
          paid: index % 3 === 0,
        })),
      },
    },
    ...tables.map((entry, index): SpecOp => ({
      op: "set_dataset",
      dataset: {
        id: `walks-${String(index + 1)}`,
        name: `Walks ${String(index + 1)}`,
        blobSha256: shas[index] ?? "",
        bytes: 200_000,
        rows: entry.rows.length,
        columns: entry.columns,
      },
    })),
    {
      op: "set_requirements",
      requirements: [
        { id: "r-chart", kind: "chart", text: "Charts of my walks", status: "planned" },
      ],
      unsupported: [],
    },
  ];
  for (let page = 0; page < STUDIO_LIMITS.pages; page += 1) {
    const pageId = page === 0 ? "home" : `area-${String(page)}`;
    if (page > 0)
      ops.push({
        op: "add_page",
        page: { id: pageId, path: `/${pageId}`, title: `Area ${String(page)}`, showInNav: true },
      });
    else ops.push({ op: "remove_block", pageId: "home", blockId: "contact" });
    const blocks = [
      page === 0
        ? null
        : {
            id: "hero",
            type: "hero",
            variant: "centered",
            slots: {
              headline: `Walks around area ${String(page)}`,
              ctaLabel: "See the chart",
              ctaHref: "#chart",
            },
            source: "model" as const,
          },
      {
        id: "features",
        type: "features",
        variant: "grid",
        slots: {
          heading: "What we do",
          items: Array.from({ length: 6 }, (_, index) => ({
            title: `Walk type ${String(index)}`,
            body: "A calm walk through the park with water and a towel at the end.",
          })),
        },
        source: "model" as const,
      },
      {
        id: "faq",
        type: "faq",
        variant: "list",
        slots: {
          heading: "Questions",
          items: Array.from({ length: 8 }, (_, index) => ({
            question: `Question ${String(index)} about walks?`,
            answer: "Yes. We walk in all weather and send a photo after each walk.",
          })),
        },
        source: "model" as const,
      },
      {
        id: "quotes",
        type: "testimonials",
        variant: "cards",
        slots: {
          heading: "What owners say",
          items: [{ quote: "Bramble comes home happy.", name: "A dog owner" }],
        },
        source: "model" as const,
        sample: true,
      },
      {
        id: "chart",
        type: "chart",
        variant: "bar",
        slots: {
          heading: "Minutes walked",
          dataset: `walks-${String((page % 2) + 1)}`,
          x: "date",
          y: "minutes",
        },
        source: "default" as const,
      },
      {
        id: "bookings",
        type: "records",
        variant: "table",
        slots: { heading: "Bookings", collection: "bookings" },
        source: "default" as const,
      },
    ];
    for (const block of blocks) if (block !== null) ops.push({ op: "add_block", pageId, block });
  }
  const homeHero: SpecOp = {
    op: "set_slots",
    pageId: "home",
    blockId: "hero",
    slots: { headline: "Leeds dog walking", ctaLabel: "See the chart", ctaHref: "#chart" },
    source: "model",
  };
  ops.push(homeHero);
  const spec = build(sampleSpec(), ops);
  const datasets = new Map(tables.map((entry, index) => [shas[index] ?? "", entry]));
  let compiled = compile(spec, { datasets });
  const rendered = tables.map((entry, index) => renderTable(entry, `rows-${String(index + 1)}`));
  for (const page of compiled.manifest.pages)
    for (const html of rendered) {
      const total = compiled.manifest.totalBytes + html.length;
      if (total > STUDIO_LIMITS.outputBytes * 0.97) continue;
      compiled = injectIntoMain(compiled, html, page.file);
    }
  return compiled;
}
