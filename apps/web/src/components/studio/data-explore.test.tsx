import type { DataTableView } from "@delegate/studio";
import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { labelColumn, rowLabel, SchemaView } from "./data-explore";

const TABLES: DataTableView[] = [
  {
    id: "11111111-1111-4111-8111-111111111111",
    name: "customers",
    columns: [{ name: "name", type: "text", required: true, unique: false }],
    publicRead: false,
    publicInsert: false,
    ownedRows: false,
    rows: 2,
    bytes: 100,
    createdAt: "2026-11-29T10:00:00.000Z",
    updatedAt: "2026-11-29T10:00:00.000Z",
  },
  {
    id: "22222222-2222-4222-8222-222222222222",
    name: "orders",
    columns: [
      {
        name: "customer",
        type: "reference",
        required: false,
        unique: false,
        references: "customers",
      },
      { name: "total", type: "number", required: false, unique: false },
    ],
    publicRead: false,
    publicInsert: false,
    ownedRows: false,
    rows: 3,
    bytes: 100,
    createdAt: "2026-11-29T10:00:00.000Z",
    updatedAt: "2026-11-29T10:00:00.000Z",
  },
];

describe("data explorer", () => {
  it("labels a referenced row by its first text column, or a short id", () => {
    expect(labelColumn(TABLES[0])).toBe("name");
    expect(labelColumn(TABLES[1])).toBeNull();
    const row = {
      id: "33333333-3333-4333-8333-333333333333",
      name: "Ada",
      created_at: "",
      updated_at: "",
    };
    expect(rowLabel(row, "name")).toBe("Ada");
    expect(rowLabel({ ...row, name: "" }, "name")).toBe("33333333");
  });

  it("shows each table's columns and where reference columns point", () => {
    const html = renderToString(<SchemaView tables={TABLES} />).replace(/<!-- -->/g, "");
    expect(html).toContain("customers");
    expect(html).toContain('aria-label="points to"');
    expect(html).toMatch(/customer<\/span>.*reference.*customers/s);
    expect(renderToString(<SchemaView tables={[]} />)).toBe("");
  });
});
