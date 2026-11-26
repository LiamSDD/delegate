import {
  applyOps,
  createBaseSpec,
  encodeDatasetTable,
  type Archetype,
  type Dataset,
  type DatasetTable,
  type ProjectSpec,
} from "@delegate/studio";
import { sha256Hex } from "@delegate/studio/node";

import { scaffoldProject } from "../scaffold";
import { KIT_VERSION } from "../version";

export const PROJECT_ID = "11111111-1111-4111-8111-111111111111";

export const EXAMPLE_BRIEFS: Readonly<Record<Archetype, string>> = {
  landing:
    "A landing page for my dog-walking business in Leeds with booking requests, prices and a few questions answered",
  business:
    "A website for my bakery called Crumb & Co in York, with our services, opening hours, team and a contact form",
  portfolio:
    "A portfolio for a product designer called Sam Rivera with case studies, experience and a blog",
  docs: "API docs for my weather service with a quickstart and an endpoint reference",
  dashboard: "A dashboard for my monthly sales CSV with charts by region",
  tracker: "A habit tracker",
  directory: "A directory of local cafés in Bristol with search and categories",
  intake: "A client intake questionnaire for my interior design studio",
};

export const SALES_TABLE: DatasetTable = {
  v: 1,
  columns: [
    { id: "month", label: "Month", type: "date" },
    { id: "region", label: "Region", type: "text" },
    { id: "revenue", label: "Revenue", type: "number" },
    { id: "orders", label: "Orders", type: "number" },
  ],
  rows: [
    ["2026-01-01", "North", 12_400, 310],
    ["2026-01-01", "South", 9_800, 240],
    ["2026-02-01", "North", 13_100, 322],
    ["2026-02-01", "South", 10_250, 251],
    ["2026-03-01", "North", 15_900, 365],
    ["2026-03-01", "South", 11_700, 280],
    ["2026-03-01", "Online", 7_450, 512],
  ],
};

export function datasetFor(table: DatasetTable, id = "sales", name = "Monthly sales"): Dataset {
  const bytes = encodeDatasetTable(table);
  return {
    id,
    name,
    blobSha256: sha256Hex(bytes),
    bytes: bytes.byteLength,
    rows: table.rows.length,
    columns: table.columns,
  };
}

export function tablesFor(entries: readonly [Dataset, DatasetTable][]): Map<string, DatasetTable> {
  return new Map(entries.map(([dataset, table]) => [dataset.blobSha256, table]));
}

export function scaffoldSpec(
  archetype: Archetype,
  options: { brief?: string; datasets?: Dataset[] } = {},
): ProjectSpec {
  const result = scaffoldProject({
    projectId: PROJECT_ID,
    brief: options.brief ?? EXAMPLE_BRIEFS[archetype],
    archetype,
    ...(options.datasets === undefined ? {} : { datasets: options.datasets }),
  });
  const built = applyOps(
    createBaseSpec({ projectId: PROJECT_ID, kitVersion: KIT_VERSION }),
    result.ops,
  );
  if (!built.ok) throw new Error(built.issues.map((issue) => issue.message).join("; "));
  return built.spec;
}
