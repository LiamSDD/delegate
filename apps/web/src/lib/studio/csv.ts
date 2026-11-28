import { CSV_UPLOAD_LIMITS, type CsvUpload } from "@delegate/studio";

export type CsvColumnType = "text" | "number" | "date" | "boolean";

export interface CsvPreview {
  upload: CsvUpload;
  bytes: number;
  rows: number;
  columns: { label: string; type: CsvColumnType }[];
  sample: string[][];
}

export type CsvProblem =
  | "empty"
  | "too_large"
  | "not_text"
  | "unbalanced_quotes"
  | "too_many_rows"
  | "too_many_columns"
  | "ragged_rows"
  | "cell_too_long"
  | "no_header";

export type CsvPreviewResult =
  { ok: true; preview: CsvPreview } | { ok: false; problem: CsvProblem; message: string };

export const CSV_PROBLEM_MESSAGES: Record<CsvProblem, string> = {
  empty: "The file is empty.",
  too_large: `The file is larger than ${String(CSV_UPLOAD_LIMITS.bytes / 1024)} KB.`,
  not_text: "The file is not UTF-8 text.",
  unbalanced_quotes: "A quoted cell is never closed.",
  too_many_rows: `The file has more than ${CSV_UPLOAD_LIMITS.rows.toLocaleString("en-GB")} rows.`,
  too_many_columns: `The file has more than ${String(CSV_UPLOAD_LIMITS.columns)} columns.`,
  ragged_rows: "Some rows have a different number of cells than the header.",
  cell_too_long: `A cell is longer than ${String(CSV_UPLOAD_LIMITS.cellChars)} characters.`,
  no_header: "The first row needs a name for every column.",
};

function fail(problem: CsvProblem): CsvPreviewResult {
  return { ok: false, problem, message: CSV_PROBLEM_MESSAGES[problem] };
}

export function splitCsv(text: string): string[][] | "unbalanced_quotes" {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let index = 0; index < text.length; index += 1) {
    const char = text.charAt(index);
    if (quoted) {
      if (char === '"') {
        if (text[index + 1] === '"') {
          cell += '"';
          index += 1;
        } else quoted = false;
      } else cell += char;
      continue;
    }
    if (char === '"' && cell === "") quoted = true;
    else if (char === ",") {
      row.push(cell);
      cell = "";
    } else if (char === "\n" || char === "\r") {
      if (char === "\r" && text[index + 1] === "\n") index += 1;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else cell += char;
  }
  if (quoted) return "unbalanced_quotes";
  if (cell !== "" || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter((candidate) => !(candidate.length === 1 && candidate[0]?.trim() === ""));
}

const NUMBER = /^-?(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$/;
const BOOLEAN = /^(?:true|false|yes|no)$/i;
const DATE = /^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2})?(?:Z|[+-]\d{2}:?\d{2})?)?$/;

function inferType(values: readonly string[]): CsvColumnType {
  const present = values.map((value) => value.trim()).filter((value) => value !== "");
  if (present.length === 0) return "text";
  if (present.every((value) => NUMBER.test(value))) return "number";
  if (present.every((value) => BOOLEAN.test(value))) return "boolean";
  if (present.every((value) => DATE.test(value) && Number.isFinite(Date.parse(value))))
    return "date";
  return "text";
}

export function datasetName(fileName: string): string {
  const stem = fileName
    .replace(/\.[^.]*$/, "")
    .replace(/[_-]+/g, " ")
    .trim();
  return (stem === "" ? "Data" : stem).slice(0, CSV_UPLOAD_LIMITS.nameChars);
}

export function previewCsv(fileName: string, text: string): CsvPreviewResult {
  const bytes = new TextEncoder().encode(text).byteLength;
  if (bytes === 0 || text.trim() === "") return fail("empty");
  if (bytes > CSV_UPLOAD_LIMITS.bytes) return fail("too_large");
  if (text.includes("\u0000")) return fail("not_text");
  const rows = splitCsv(text.replace(/^\uFEFF/, ""));
  if (rows === "unbalanced_quotes") return fail("unbalanced_quotes");
  const [header, ...body] = rows;
  if (header === undefined || header.some((cell) => cell.trim() === "")) return fail("no_header");
  if (header.length > CSV_UPLOAD_LIMITS.columns) return fail("too_many_columns");
  if (body.length > CSV_UPLOAD_LIMITS.rows) return fail("too_many_rows");
  if (body.some((row) => row.length !== header.length)) return fail("ragged_rows");
  if (rows.some((row) => row.some((cell) => cell.length > CSV_UPLOAD_LIMITS.cellChars)))
    return fail("cell_too_long");
  return {
    ok: true,
    preview: {
      upload: { name: datasetName(fileName), text },
      bytes,
      rows: body.length,
      columns: header.map((label, column) => ({
        label: label.trim(),
        type: inferType(body.map((row) => row[column] ?? "")),
      })),
      sample: body.slice(0, 5),
    },
  };
}

export async function readCsvFile(file: File): Promise<CsvPreviewResult> {
  if (file.size > CSV_UPLOAD_LIMITS.bytes) return fail("too_large");
  if (file.size === 0) return fail("empty");
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer());
  } catch {
    return fail("not_text");
  }
  return previewCsv(file.name, text);
}
