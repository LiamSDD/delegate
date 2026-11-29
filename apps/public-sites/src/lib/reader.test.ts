import { sampleSpec } from "@delegate/studio/testing";
import { describe, expect, it } from "vitest";

import {
  createSqlReader,
  ReaderMisconfiguredError,
  readerRoleQuery,
  SET_READER_ROLE,
  type Statement,
} from "./reader";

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

  it("asks studio_link_access whether a link is shown and counted, open when it answers nothing", async () => {
    const calls: { text: string; params: readonly unknown[] }[] = [];
    const answers: unknown[][] = [[{ visible: false, counted: false }], []];
    const reader = createSqlReader((text, params) => {
      if (text.includes("has_table_privilege")) return Promise.resolve([{ wide: false }]);
      calls.push({ text, params });
      return Promise.resolve(answers.shift() ?? []);
    });
    expect(await reader.access(SLUG, true)).toEqual({ visible: false, counted: false });
    expect(await reader.access(SLUG, false)).toEqual({ visible: true, counted: false });
    expect(calls).toEqual([
      { text: "select * from studio_link_access($1, $2)", params: [SLUG, true] },
      { text: "select * from studio_link_access($1, $2)", params: [SLUG, false] },
    ]);
  });

  it("reads an embed and one of its files through the two embed functions only", async () => {
    const embedId = "33333333-3333-4333-8333-333333333333";
    const body = new TextEncoder().encode("<p>hi</p>");
    const statements: { text: string; params: readonly unknown[] }[] = [];
    const reader = createSqlReader((text, params) => {
      statements.push({ text, params });
      if (text.includes("has_table_privilege")) return Promise.resolve([{ wide: false }]);
      if (text.includes("resolve_studio_embed"))
        return Promise.resolve([
          {
            embed_id: embedId,
            project_id: "11111111-1111-4111-8111-111111111111",
            kind: "static",
            version_id: "44444444-4444-4444-8444-444444444444",
            deployment_url: null,
            origins: ["https://shop.example.com"],
            output_hash: "b".repeat(64),
          },
        ]);
      return Promise.resolve([
        {
          media_type: "text/html; charset=utf-8",
          sha256: "c".repeat(64),
          body: `\\x${Buffer.from(body).toString("hex")}`,
        },
      ]);
    });
    expect(await reader.resolveEmbed(embedId)).toEqual({
      embedId,
      projectId: "11111111-1111-4111-8111-111111111111",
      kind: "static",
      origins: ["https://shop.example.com"],
      outputHash: "b".repeat(64),
      deploymentUrl: null,
    });
    const file = await reader.readEmbedFile(embedId, "index.html");
    expect(file && new TextDecoder().decode(file.bytes)).toBe("<p>hi</p>");
    expect(await reader.resolveEmbed("not-a-uuid")).toBeNull();
    const calls = statements.filter((entry) => !entry.text.includes("has_table_privilege"));
    expect(calls).toEqual([
      { text: "select * from resolve_studio_embed($1)", params: [embedId] },
      { text: "select * from read_studio_embed_file($1, $2)", params: [embedId, "index.html"] },
    ]);
    expect(statements[0]?.text).toContain("studio_embeds");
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

describe("the reader role query", () => {
  it("runs every reader statement after switching to the reader role in the same transaction", async () => {
    const transactions: Statement[][] = [];
    const query = readerRoleQuery((statements) => {
      transactions.push([...statements]);
      return Promise.resolve([[], [{ ok: true }]]);
    });
    expect(await query("select * from resolve_public_link($1)", [SLUG])).toEqual([{ ok: true }]);
    expect(transactions).toEqual([
      [
        { text: "set local role delegate_public_reader", params: [] },
        { text: "select * from resolve_public_link($1)", params: [SLUG] },
      ],
    ]);
    expect(SET_READER_ROLE).toBe("set local role delegate_public_reader");
  });
});
