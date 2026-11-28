import {
  CSV_UPLOAD_LIMITS,
  DATASET_BLOB_MEDIA_TYPE,
  DatasetSchema,
  DatasetTableSchema,
  encodeDatasetTable,
  STUDIO_LIMITS,
  type Dataset,
  type DatasetCell,
  type DatasetTable,
} from "@delegate/studio";
import { sha256Hex } from "@delegate/studio/node";

export type CsvColumnType = Dataset["columns"][number]["type"];

export interface ParsedCsv {
  dataset: Dataset;
  table: DatasetTable;
  blob: { sha256: string; mediaType: string; bytes: Uint8Array };
}

export type CsvRefusal =
  | "too_large"
  | "not_utf8"
  | "nul_byte"
  | "empty"
  | "too_many_rows"
  | "too_many_columns"
  | "cell_too_long"
  | "unclosed_quote"
  | "text_after_quote"
  | "ragged_row";

export type CsvResult =
  { ok: true; value: ParsedCsv } | { ok: false; refusal: CsvRefusal; message: string };

const utf8 = new TextEncoder();

function refuse(refusal: CsvRefusal, message: string): CsvResult {
  return { ok: false, refusal, message };
}

export function decodeCsvBytes(
  bytes: Uint8Array,
): { ok: true; text: string } | { ok: false; refusal: CsvRefusal; message: string } {
  if (bytes.byteLength > CSV_UPLOAD_LIMITS.bytes)
    return {
      ok: false,
      refusal: "too_large",
      message: `The file is ${kilobytes(bytes.byteLength)}; Studio takes CSV files up to ${kilobytes(CSV_UPLOAD_LIMITS.bytes)}.`,
    };
  try {
    return { ok: true, text: new TextDecoder("utf-8", { fatal: true }).decode(bytes) };
  } catch {
    return {
      ok: false,
      refusal: "not_utf8",
      message: "The file is not UTF-8 text. Save it as “CSV UTF-8” and upload it again.",
    };
  }
}

function kilobytes(bytes: number): string {
  return `${String(Math.ceil(bytes / 1024))} KB`;
}

type Delimiter = "," | ";" | "\t";

function delimiterOf(text: string): Delimiter {
  const counts: Record<Delimiter, number> = { ",": 0, ";": 0, "\t": 0 };
  let quoted = false;
  for (const char of text) {
    if (char === '"') quoted = !quoted;
    else if (!quoted && (char === "\n" || char === "\r")) break;
    else if (!quoted && (char === "," || char === ";" || char === "\t")) counts[char] += 1;
  }
  if (counts[","] > 0 || (counts[";"] === 0 && counts["\t"] === 0)) return ",";
  return counts[";"] >= counts["\t"] ? ";" : "\t";
}

interface Cell {
  text: string;
  quoted: boolean;
}

type Records =
  { ok: true; records: Cell[][] } | { ok: false; refusal: CsvRefusal; message: string };

function readRecords(text: string, delimiter: Delimiter): Records {
  const records: Cell[][] = [];
  let record: Cell[] = [];
  let cell = "";
  let quoted = false;
  let inQuotes = false;
  let afterQuote = false;
  let line = 1;
  let quoteLine = 1;
  const maxRecords = CSV_UPLOAD_LIMITS.rows + 2;
  const tooLong = (): Records => ({
    ok: false,
    refusal: "cell_too_long",
    message: `A cell on line ${String(line)} is longer than ${String(CSV_UPLOAD_LIMITS.cellChars)} characters. Shorten it and upload again.`,
  });
  const endCell = () => {
    record.push({ text: cell, quoted });
    cell = "";
    quoted = false;
    afterQuote = false;
  };
  const endRecord = () => {
    endCell();
    if (!(record.length === 1 && record[0]?.text === "" && !record[0].quoted)) records.push(record);
    record = [];
  };
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index] ?? "";
    if (inQuotes) {
      if (char === '"') {
        if (text[index + 1] === '"') {
          cell += '"';
          index += 1;
        } else {
          inQuotes = false;
          afterQuote = true;
        }
      } else {
        if (char === "\n" || (char === "\r" && text[index + 1] !== "\n")) line += 1;
        cell += char;
      }
      if (cell.length > CSV_UPLOAD_LIMITS.cellChars) return tooLong();
      continue;
    }
    if (char === delimiter) {
      endCell();
      continue;
    }
    if (char === "\r" || char === "\n") {
      if (char === "\r" && text[index + 1] === "\n") index += 1;
      endRecord();
      line += 1;
      if (records.length > maxRecords) break;
      continue;
    }
    if (afterQuote) {
      if (char === " " || char === "\t") continue;
      return {
        ok: false,
        refusal: "text_after_quote",
        message: `A quoted cell on line ${String(line)} has more text after its closing quote. Put the whole cell inside the quotes.`,
      };
    }
    if (char === '"' && cell.trim() === "") {
      cell = "";
      quoted = true;
      inQuotes = true;
      quoteLine = line;
      continue;
    }
    cell += char;
    if (cell.length > CSV_UPLOAD_LIMITS.cellChars) return tooLong();
  }
  if (inQuotes)
    return {
      ok: false,
      refusal: "unclosed_quote",
      message: `A quoted cell that starts on line ${String(quoteLine)} is never closed. Check for a missing quote mark.`,
    };
  if (cell !== "" || quoted || record.length > 0) endRecord();
  return { ok: true, records };
}

const NUMBER = /^-?(?:0|[1-9]\d{0,14})(?:\.\d{1,12})?$/;
const BOOLEAN_WORDS: Readonly<Record<string, boolean>> = {
  true: true,
  false: false,
  yes: true,
  no: false,
};
const DATE =
  /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])(?:[T ]\d{2}:\d{2}(?::\d{2})?(?:Z|[+-]\d{2}:\d{2})?)?$/;
const FORMULA_START = /^[=+\-@]/;

export function isFormulaLike(text: string): boolean {
  return FORMULA_START.test(text) && !NUMBER.test(text);
}

function isNumber(text: string): boolean {
  return NUMBER.test(text) && Number.isFinite(Number(text));
}

function isBoolean(text: string): boolean {
  return BOOLEAN_WORDS[text.toLowerCase()] !== undefined;
}

function isDate(text: string): boolean {
  return (
    DATE.test(text) && !Number.isNaN(Date.parse(text.length === 10 ? `${text}T00:00:00Z` : text))
  );
}

function columnType(values: readonly string[]): CsvColumnType {
  const present = values.filter((value) => value !== "");
  if (present.length === 0) return "text";
  if (present.some(isFormulaLike)) return "text";
  if (present.every(isNumber)) return "number";
  if (present.every(isBoolean)) return "boolean";
  if (present.every(isDate)) return "date";
  return "text";
}

function typedCell(text: string, type: CsvColumnType): DatasetCell {
  if (text === "") return null;
  if (type === "number") return Number(text);
  if (type === "boolean") return BOOLEAN_WORDS[text.toLowerCase()] ?? null;
  return text;
}

function words(label: string): string[] {
  return label
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/ß/g, "ss")
    .replace(/æ/g, "ae")
    .replace(/[øœ]/g, "o")
    .split(/[^a-z0-9]+/)
    .filter((word) => word !== "");
}

function columnId(label: string, index: number, taken: Set<string>): string {
  const parts = words(label);
  let id = parts
    .map((word, position) =>
      position === 0 ? word : `${word[0]?.toUpperCase() ?? ""}${word.slice(1)}`,
    )
    .join("")
    .slice(0, 36);
  if (!/^[a-z]/.test(id)) id = `col${id === "" ? String(index + 1) : id}`.slice(0, 36);
  let unique = id;
  for (let suffix = 2; taken.has(unique); suffix += 1) unique = `${id}${String(suffix)}`;
  taken.add(unique);
  return unique;
}

export function datasetIdFromName(name: string): string {
  const slug = words(name.replace(/\.(csv|tsv|txt)$/i, ""))
    .join("-")
    .slice(0, 32)
    .replace(/-+$/, "");
  return /^[a-z]/.test(slug) ? slug : `data${slug === "" ? "" : `-${slug}`}`.slice(0, 32);
}

function columnLabel(text: string, index: number): string {
  const label = text.replace(/\s+/g, " ").trim().slice(0, 80);
  return label === "" ? `Column ${String(index + 1)}` : label;
}

export function parseCsv(name: string, input: string): CsvResult {
  const size = utf8.encode(input).byteLength;
  if (size > CSV_UPLOAD_LIMITS.bytes)
    return refuse(
      "too_large",
      `The file is ${kilobytes(size)}; Studio takes CSV files up to ${kilobytes(CSV_UPLOAD_LIMITS.bytes)}.`,
    );
  if (input.includes("\u0000"))
    return refuse("nul_byte", "The file contains a NUL byte, so it is not a text CSV file.");
  if (!input.isWellFormed())
    return refuse(
      "not_utf8",
      "The file is not UTF-8 text. Save it as “CSV UTF-8” and upload it again.",
    );
  const text = input.startsWith("﻿") ? input.slice(1) : input;
  const read = readRecords(text, delimiterOf(text));
  if (!read.ok) return read;
  const [header, ...body] = read.records;
  if (header === undefined || header.every((cell) => cell.text.trim() === ""))
    return refuse("empty", "The file has no header row. The first line names the columns.");
  if (header.length > CSV_UPLOAD_LIMITS.columns)
    return refuse(
      "too_many_columns",
      `The file has ${String(header.length)} columns; Studio takes up to ${String(CSV_UPLOAD_LIMITS.columns)}.`,
    );
  if (body.length > CSV_UPLOAD_LIMITS.rows)
    return refuse(
      "too_many_rows",
      `The file has more than ${CSV_UPLOAD_LIMITS.rows.toLocaleString("en-GB")} rows; Studio takes up to ${CSV_UPLOAD_LIMITS.rows.toLocaleString("en-GB")}.`,
    );
  const width = header.length;
  const grid: string[][] = [];
  for (const [index, record] of body.entries()) {
    const extra = record.slice(width);
    if (extra.some((cell) => cell.text.trim() !== ""))
      return refuse(
        "ragged_row",
        `Row ${String(index + 2)} has ${String(record.length)} cells, but the header names ${String(width)} columns.`,
      );
    grid.push(Array.from({ length: width }, (_, column) => (record[column]?.text ?? "").trim()));
  }
  const taken = new Set<string>();
  const columns = header.map((cell, index) => {
    const label = columnLabel(cell.text, index);
    return {
      id: columnId(label, index, taken),
      label,
      type: columnType(grid.map((row) => row[index] ?? "")),
    };
  });
  const table = DatasetTableSchema.parse({
    v: 1,
    columns,
    rows: grid.map((row) =>
      row.map((value, index) => typedCell(value, columns[index]?.type ?? "text")),
    ),
  });
  const bytes = encodeDatasetTable(table);
  if (bytes.byteLength > STUDIO_LIMITS.datasetBytes)
    return refuse(
      "too_large",
      `Once typed, the table is ${kilobytes(bytes.byteLength)}; Studio stores tables up to ${kilobytes(STUDIO_LIMITS.datasetBytes)}. Remove some rows or columns.`,
    );
  const sha256 = sha256Hex(bytes);
  const datasetName = name.replace(/\s+/g, " ").trim().slice(0, 80) || "Data";
  const dataset = DatasetSchema.parse({
    id: datasetIdFromName(datasetName),
    name: datasetName,
    blobSha256: sha256,
    bytes: bytes.byteLength,
    rows: table.rows.length,
    columns: table.columns,
  });
  return {
    ok: true,
    value: { dataset, table, blob: { sha256, mediaType: DATASET_BLOB_MEDIA_TYPE, bytes } },
  };
}
