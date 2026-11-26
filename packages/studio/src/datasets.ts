import { z } from "zod";

import { STUDIO_LIMITS } from "./limits";
import { canonicalJson } from "./ops";
import { DatasetColumnSchema, type ProjectSpec } from "./spec";

export const DATASET_BLOB_MEDIA_TYPE = "application/vnd.delegate.dataset+json";

export const CSV_UPLOAD_LIMITS = {
  bytes: STUDIO_LIMITS.datasetBytes,
  rows: STUDIO_LIMITS.datasetRows,
  columns: STUDIO_LIMITS.datasetColumns,
  cellChars: 400,
  nameChars: 80,
} as const;

export const DatasetCellSchema = z.union([
  z.string().max(CSV_UPLOAD_LIMITS.cellChars),
  z.number(),
  z.boolean(),
  z.null(),
]);
export type DatasetCell = z.infer<typeof DatasetCellSchema>;

export const DatasetTableSchema = z
  .strictObject({
    v: z.literal(1),
    columns: z.array(DatasetColumnSchema).min(1).max(CSV_UPLOAD_LIMITS.columns),
    rows: z
      .array(z.array(DatasetCellSchema).max(CSV_UPLOAD_LIMITS.columns))
      .max(CSV_UPLOAD_LIMITS.rows),
  })
  .refine((table) => table.rows.every((row) => row.length === table.columns.length), {
    error: "Every dataset row has one cell per column",
  });
export type DatasetTable = z.infer<typeof DatasetTableSchema>;

export type DatasetTables = ReadonlyMap<string, DatasetTable>;

export const NO_DATASETS: DatasetTables = new Map<string, DatasetTable>();

export function encodeDatasetTable(table: DatasetTable): Uint8Array {
  return new TextEncoder().encode(canonicalJson(DatasetTableSchema.parse(table)));
}

export function decodeDatasetTable(bytes: Uint8Array): DatasetTable | null {
  if (bytes.byteLength > STUDIO_LIMITS.datasetBytes) return null;
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    const parsed = DatasetTableSchema.safeParse(JSON.parse(text));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export interface LoadedDatasets {
  tables: Map<string, DatasetTable>;
  missing: string[];
}

export async function loadDatasetTables(
  spec: Pick<ProjectSpec, "datasets">,
  getBlob: (sha256: string) => Promise<Uint8Array | null>,
): Promise<LoadedDatasets> {
  const tables = new Map<string, DatasetTable>();
  const missing: string[] = [];
  for (const dataset of spec.datasets) {
    if (tables.has(dataset.blobSha256)) continue;
    const bytes = await getBlob(dataset.blobSha256);
    const table = bytes === null ? null : decodeDatasetTable(bytes);
    if (table === null) missing.push(dataset.id);
    else tables.set(dataset.blobSha256, table);
  }
  return { tables, missing };
}

export interface DatasetModelView {
  id: string;
  rows: number;
  columns: { id: string; type: string }[];
}

export function datasetModelView(spec: Pick<ProjectSpec, "datasets">): DatasetModelView[] {
  return spec.datasets.map((dataset) => ({
    id: dataset.id,
    rows: dataset.rows,
    columns: dataset.columns.map((column) => ({ id: column.id, type: column.type })),
  }));
}
