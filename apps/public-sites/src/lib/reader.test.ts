import { sampleSpec } from "@delegate/studio/testing";
import { describe, expect, it } from "vitest";

import { createSqlReader, ReaderMisconfiguredError } from "./reader";

const SLUG = "AbCdEfGhIjKlMnOpQrStUv";

describe("the public reader", () => {
  it("calls only the two reader functions and parses their rows", async () => {
    const statements: string[] = [];
    const reader = createSqlReader((text) => {
      statements.push(text);
      if (text.includes("has_table_privilege")) return Promise.resolve([{ wide: false }]);
      if (text.includes("resolve_public_link"))
        return Promise.resolve([
          {
            slug: SLUG,
            output_hash: "a".repeat(64),
            kit_version: "1.0.0",
            created_at: "2026-11-26T10:00:00Z",
            expires_at: "2026-11-29T10:00:00Z",
            spec: sampleSpec(),
            blobs: [],
          },
        ]);
      return Promise.resolve([{ recorded: true, suspended: false, limited: false }]);
    });
    const page = await reader.resolve(SLUG);
    expect(page?.expiresAt).toBe("2026-11-29T10:00:00.000Z");
    expect(await reader.report({ slug: SLUG, reporter: "198.51.100.1", reason: "scam" })).toEqual({
      recorded: true,
      suspended: false,
      limited: false,
    });
    expect(statements.filter((text) => !text.includes("has_table_privilege"))).toEqual([
      "select * from resolve_public_link($1)",
      "select * from report_public_link($1, $2, $3, $4)",
    ]);
  });

  it("refuses to serve with a connection that can read tables", async () => {
    const reader = createSqlReader(() => Promise.resolve([{ wide: true }]));
    await expect(reader.resolve(SLUG)).rejects.toBeInstanceOf(ReaderMisconfiguredError);
  });

  it("treats a malformed row as no page", async () => {
    const reader = createSqlReader((text) =>
      Promise.resolve(text.includes("has_table_privilege") ? [{ wide: false }] : [{ slug: 1 }]),
    );
    expect(await reader.resolve(SLUG)).toBeNull();
  });
});
