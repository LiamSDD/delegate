import { CSV_UPLOAD_LIMITS, decodeDatasetTable, DatasetSchema } from "@delegate/studio";
import { sha256Hex } from "@delegate/studio/node";
import { describe, expect, it } from "vitest";

import { datasetIdFromName, decodeCsvBytes, parseCsv, type CsvRefusal } from "./csv";

function accepted(name: string, text: string) {
  const result = parseCsv(name, text);
  if (!result.ok) throw new Error(`expected the CSV to be accepted: ${result.message}`);
  return result.value;
}

function lines(count: number, row: (index: number) => string): string {
  return Array.from({ length: count }, (_, index) => row(index)).join("\n");
}

describe("the bounded CSV parser", () => {
  it("types columns from a header row and stores the table as canonical JSON", () => {
    const parsed = accepted(
      "Walks 2026.csv",
      "Day,Walks,Paid,Started\nMonday,4,yes,2026-01-05\nTuesday,6,no,2026-01-06\nWednesday,,yes,\n",
    );
    expect(parsed.dataset).toEqual(DatasetSchema.parse(parsed.dataset));
    expect(parsed.dataset).toMatchObject({ id: "walks-2026", name: "Walks 2026.csv", rows: 3 });
    expect(parsed.table.columns).toEqual([
      { id: "day", label: "Day", type: "text" },
      { id: "walks", label: "Walks", type: "number" },
      { id: "paid", label: "Paid", type: "boolean" },
      { id: "started", label: "Started", type: "date" },
    ]);
    expect(parsed.table.rows).toEqual([
      ["Monday", 4, true, "2026-01-05"],
      ["Tuesday", 6, false, "2026-01-06"],
      ["Wednesday", null, true, null],
    ]);
    expect(parsed.blob.sha256).toBe(sha256Hex(parsed.blob.bytes));
    expect(decodeDatasetTable(parsed.blob.bytes)).toEqual(parsed.table);
    expect(parsed.dataset.bytes).toBe(parsed.blob.bytes.byteLength);
  });

  it("reads RFC 4180 quoting: delimiters, quotes and line breaks inside quoted cells", () => {
    const parsed = accepted(
      "q.csv",
      'Name,Note\n"Smith, Jo","She said ""hi"""\n"Line\nbreak",plain\n',
    );
    expect(parsed.table.rows).toEqual([
      ["Smith, Jo", 'She said "hi"'],
      ["Line\nbreak", "plain"],
    ]);
  });

  it("makes slug column ids that are unique and start with a letter", () => {
    const parsed = accepted("x", "Walk date,walk date,2026 sales,,Größe £\n1,2,3,4,5\n");
    expect(parsed.table.columns.map((column) => [column.id, column.label])).toEqual([
      ["walkDate", "Walk date"],
      ["walkDate2", "walk date"],
      ["col2026Sales", "2026 sales"],
      ["column4", "Column 4"],
      ["grosse", "Größe £"],
    ]);
  });

  it("reads semicolon and tab separated files from their header", () => {
    expect(accepted("s", "a;b\n1;2\n").table.rows).toEqual([[1, 2]]);
    expect(accepted("t", "a\tb\n1\t2\n").table.rows).toEqual([[1, 2]]);
  });

  it("names a dataset with a slug and falls back when the name has no letters first", () => {
    expect(datasetIdFromName("Sales Q1.csv")).toBe("sales-q1");
    expect(datasetIdFromName("2026.csv")).toBe("data-2026");
    expect(datasetIdFromName("!!!")).toBe("data");
  });

  interface HostileRow {
    name: string;
    text: () => string;
    refusal?: CsvRefusal;
    check?: (parsed: ReturnType<typeof accepted>) => void;
  }

  const HOSTILE: readonly HostileRow[] = [
    {
      name: "formula cells are kept as text and never evaluated",
      text: () =>
        'Item,Total\nA,=SUM(1+1)\nB,"=HYPERLINK(""https://evil.example"")"\nC,@cmd\nD,+44 113 496 0000\n',
      check: (parsed) => {
        expect(parsed.table.columns[1]?.type).toBe("text");
        expect(parsed.table.rows.map((row) => row[1])).toEqual([
          "=SUM(1+1)",
          '=HYPERLINK("https://evil.example")',
          "@cmd",
          "+44 113 496 0000",
        ]);
      },
    },
    {
      name: "a negative number is a number, not a formula",
      text: () => "Item,Change\nA,-12.5\nB,3\n",
      check: (parsed) => {
        expect(parsed.table.columns[1]?.type).toBe("number");
        expect(parsed.table.rows.map((row) => row[1])).toEqual([-12.5, 3]);
      },
    },
    {
      name: "a 2 MB file",
      text: () => `a,b\n${"x,y\n".repeat(2 * 1024 * 256)}`,
      refusal: "too_large",
    },
    {
      name: "3,000 rows",
      text: () => `n\n${lines(3_000, (index) => String(index))}`,
      refusal: "too_many_rows",
    },
    {
      name: "exactly 2,000 rows",
      text: () => `n\n${lines(CSV_UPLOAD_LIMITS.rows, (index) => String(index))}\n`,
      check: (parsed) => {
        expect(parsed.dataset.rows).toBe(CSV_UPLOAD_LIMITS.rows);
      },
    },
    {
      name: "30 columns",
      text: () =>
        `${lines(1, () => Array.from({ length: 30 }, (_, index) => `c${String(index)}`).join(","))}\n1\n`,
      refusal: "too_many_columns",
    },
    {
      name: "a 5,000-character cell",
      text: () => `a,b\n1,${"w".repeat(5_000)}\n`,
      refusal: "cell_too_long",
    },
    {
      name: "a 5,000-character quoted cell",
      text: () => `a,b\n1,"${"w".repeat(5_000)}"\n`,
      refusal: "cell_too_long",
    },
    {
      name: "unbalanced quotes",
      text: () => 'a,b\n1,"open\n2,3\n',
      refusal: "unclosed_quote",
    },
    {
      name: "text after a closing quote",
      text: () => 'a,b\n1,"closed"tail\n',
      refusal: "text_after_quote",
    },
    {
      name: "a byte-order mark",
      text: () => "﻿Day,Walks\nMon,1\n",
      check: (parsed) => {
        expect(parsed.table.columns[0]).toEqual({ id: "day", label: "Day", type: "text" });
      },
    },
    {
      name: "CRLF and bare CR line endings",
      text: () => "a,b\r\n1,2\r3,4\r\n5,6",
      check: (parsed) => {
        expect(parsed.table.rows).toEqual([
          [1, 2],
          [3, 4],
          [5, 6],
        ]);
      },
    },
    { name: "a NUL byte", text: () => "a,b\n1,\u00002\n", refusal: "nul_byte" },
    { name: "a lone surrogate", text: () => "a,b\n1,\ud800\n", refusal: "not_utf8" },
    { name: "an empty file", text: () => "\n\n", refusal: "empty" },
    {
      name: "a row with more cells than the header",
      text: () => "a,b\n1,2,3\n",
      refusal: "ragged_row",
    },
    {
      name: "a short row is padded with empty cells",
      text: () => "a,b,c\n1\n",
      check: (parsed) => {
        expect(parsed.table.rows).toEqual([[1, null, null]]);
      },
    },
  ];

  it.each(HOSTILE)(
    "$name: accepted in its bounded form or refused with a designed message",
    (row) => {
      const result = parseCsv("hostile.csv", row.text());
      if (row.refusal !== undefined) {
        expect(result).toMatchObject({ ok: false, refusal: row.refusal });
        if (!result.ok) {
          expect(result.message).toMatch(/^[A-Z].+\.$/);
          expect(result.message.length).toBeLessThan(200);
        }
        return;
      }
      if (!result.ok) throw new Error(result.message);
      expect(decodeDatasetTable(result.value.blob.bytes)).toEqual(result.value.table);
      row.check?.(result.value);
    },
  );

  it("refuses bytes that are not UTF-8 before they become text", () => {
    expect(decodeCsvBytes(new Uint8Array([0x61, 0x2c, 0xff, 0xfe, 0x0a]))).toMatchObject({
      ok: false,
      refusal: "not_utf8",
    });
    expect(decodeCsvBytes(new Uint8Array(CSV_UPLOAD_LIMITS.bytes + 1))).toMatchObject({
      ok: false,
      refusal: "too_large",
    });
    expect(decodeCsvBytes(new TextEncoder().encode("a,b\n1,2"))).toEqual({
      ok: true,
      text: "a,b\n1,2",
    });
  });
});
