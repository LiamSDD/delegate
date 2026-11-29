import { describe, expect, it } from "vitest";

import {
  parseInline,
  parseMarkdown,
  parseMarkdownSections,
  safeHref,
  type MdBlock,
  type MdInline,
} from "./markdown";

function only(text: string): MdBlock {
  const blocks = parseMarkdown(text);
  expect(blocks).toHaveLength(1);
  const [block] = blocks;
  if (block === undefined) throw new Error("no block");
  return block;
}

function plainText(nodes: readonly MdInline[]): string {
  return nodes
    .map((node) => {
      if (node.type === "text" || node.type === "code") return node.text;
      if (node.type === "break") return "\n";
      return plainText(node.children);
    })
    .join("");
}

function hrefs(nodes: readonly MdInline[]): string[] {
  return nodes.flatMap((node) => {
    if (node.type === "link") return [node.href, ...hrefs(node.children)];
    if (node.type === "strong" || node.type === "em" || node.type === "strike")
      return hrefs(node.children);
    return [];
  });
}

describe("parseMarkdown blocks", () => {
  it("reads ATX headings, capping deep levels at 4 and dropping closing hashes", () => {
    expect(parseMarkdown("# One\n## Two ##\n### Three\n#### Four\n###### Six")).toEqual([
      { type: "heading", level: 1, children: [{ type: "text", text: "One" }] },
      { type: "heading", level: 2, children: [{ type: "text", text: "Two" }] },
      { type: "heading", level: 3, children: [{ type: "text", text: "Three" }] },
      { type: "heading", level: 4, children: [{ type: "text", text: "Four" }] },
      { type: "heading", level: 4, children: [{ type: "text", text: "Six" }] },
    ]);
  });

  it("does not treat a hashtag or C# as a heading marker", () => {
    expect(only("#hashtag").type).toBe("paragraph");
    expect(only("# Using C#")).toEqual({
      type: "heading",
      level: 1,
      children: [{ type: "text", text: "Using C#" }],
    });
  });

  it("splits paragraphs on blank lines and keeps single newlines as line breaks", () => {
    expect(parseMarkdown("First line\nsecond line\n\nNext")).toEqual([
      {
        type: "paragraph",
        children: [
          { type: "text", text: "First line" },
          { type: "break" },
          { type: "text", text: "second line" },
        ],
      },
      { type: "paragraph", children: [{ type: "text", text: "Next" }] },
    ]);
  });

  it("reads unordered and ordered lists with their start number", () => {
    const [bullets, numbers] = parseMarkdown("- one\n- two\n\n3. three\n4. four");
    expect(bullets).toMatchObject({ type: "list", ordered: false, items: [{}, {}] });
    expect(numbers).toMatchObject({ type: "list", ordered: true, start: 3 });
    if (numbers?.type !== "list") throw new Error("expected a list");
    expect(numbers.items.map((item) => item.children)).toEqual([
      [{ type: "paragraph", children: [{ type: "text", text: "three" }] }],
      [{ type: "paragraph", children: [{ type: "text", text: "four" }] }],
    ]);
  });

  it("nests a list indented under an item, including the two-space style", () => {
    for (const text of [
      "1. Install\n   - pnpm\n   - node\n2. Run",
      "1. Install\n  - pnpm\n  - node\n2. Run",
    ]) {
      const list = only(text);
      if (list.type !== "list") throw new Error("expected a list");
      expect(list.items).toHaveLength(2);
      const [first] = list.items;
      expect(first?.children).toEqual([
        { type: "paragraph", children: [{ type: "text", text: "Install" }] },
        {
          type: "list",
          ordered: false,
          start: 1,
          items: [
            {
              checked: null,
              children: [{ type: "paragraph", children: [{ type: "text", text: "pnpm" }] }],
            },
            {
              checked: null,
              children: [{ type: "paragraph", children: [{ type: "text", text: "node" }] }],
            },
          ],
        },
      ]);
    }
  });

  it("reads task list items", () => {
    const list = only("- [x] shipped\n- [ ] pending");
    if (list.type !== "list") throw new Error("expected a list");
    expect(
      list.items.map((item) => [
        item.checked,
        plainText(
          item.children.flatMap((child) => (child.type === "paragraph" ? child.children : [])),
        ),
      ]),
    ).toEqual([
      [true, "shipped"],
      [false, "pending"],
    ]);
  });

  it("keeps a fenced code block inside a list item", () => {
    const list = only("1. Install:\n   ```bash\n   pnpm install\n   ```\n2. Start");
    if (list.type !== "list") throw new Error("expected a list");
    expect(list.items[0]?.children[1]).toEqual({
      type: "code",
      code: "pnpm install",
      lang: "bash",
      filename: null,
      open: false,
    });
    expect(list.items).toHaveLength(2);
  });

  it("reads blockquotes with nested blocks", () => {
    expect(only("> Quoted **text**\n>\n> - item")).toEqual({
      type: "blockquote",
      children: [
        {
          type: "paragraph",
          children: [
            { type: "text", text: "Quoted " },
            { type: "strong", children: [{ type: "text", text: "text" }] },
          ],
        },
        {
          type: "list",
          ordered: false,
          start: 1,
          items: [
            {
              checked: null,
              children: [{ type: "paragraph", children: [{ type: "text", text: "item" }] }],
            },
          ],
        },
      ],
    });
  });

  it("reads GFM tables with alignment and pads ragged rows", () => {
    const table = only(
      "| Name | Size | Note |\n| :--- | ---: | :-: |\n| a | 1 |\n| b | 2 | ok | extra |",
    );
    if (table.type !== "table") throw new Error("expected a table");
    expect(table.align).toEqual(["left", "right", "center"]);
    expect(table.header.map(plainText)).toEqual(["Name", "Size", "Note"]);
    expect(table.rows.map((row) => row.map(plainText))).toEqual([
      ["a", "1", ""],
      ["b", "2", "ok"],
    ]);
  });

  it("starts a table directly after a paragraph line and keeps escaped pipes", () => {
    const [intro, table] = parseMarkdown("Results:\n| a | b |\n|---|---|\n| x \\| y | `z` |");
    expect(intro?.type).toBe("paragraph");
    if (table?.type !== "table") throw new Error("expected a table");
    expect(table.rows[0]?.map(plainText)).toEqual(["x | y", "z"]);
  });

  it("reads thematic breaks", () => {
    expect(parseMarkdown("a\n\n---\n\n* * *\n\nb").map((block) => block.type)).toEqual([
      "paragraph",
      "hr",
      "hr",
      "paragraph",
    ]);
  });
});

describe("code fences", () => {
  it("reads the language and a filename from title, colon and path forms", () => {
    const fences = [
      '```ts title="src/a.ts"\nx\n```',
      "```ts:src/a.ts\nx\n```",
      "```src/a.ts\nx\n```",
      "```package.json\nx\n```",
      "```python\nx\n```",
      "```\nx\n```",
    ].map((text) => only(text));
    expect(
      fences.map((block) => (block.type === "code" ? [block.lang, block.filename] : null)),
    ).toEqual([
      ["ts", "src/a.ts"],
      ["ts", "src/a.ts"],
      ["ts", "src/a.ts"],
      ["json", "package.json"],
      ["python", null],
      [null, null],
    ]);
  });

  it("keeps an unclosed fence open to the end of the message", () => {
    expect(parseMarkdown("Here:\n```ts\nconst a = 1;\n\nconst b = 2;")).toEqual([
      { type: "paragraph", children: [{ type: "text", text: "Here:" }] },
      {
        type: "code",
        code: "const a = 1;\n\nconst b = 2;",
        lang: "ts",
        filename: null,
        open: true,
      },
    ]);
  });

  it("hides a closing fence that is still streaming in", () => {
    expect(only("```js\nrun()\n``")).toMatchObject({ code: "run()", open: true });
    expect(only("```js\nrun()\n```")).toMatchObject({ code: "run()", open: false });
  });

  it("does not parse markdown inside a code block", () => {
    expect(only("```md\n# not a heading\n- not a list\n```")).toMatchObject({
      type: "code",
      code: "# not a heading\n- not a list",
    });
  });
});

describe("inline markdown", () => {
  it("reads strong, emphasis, strike, code and line breaks", () => {
    expect(parseInline("**bold** *it* _also_ ~~gone~~ `x = 1`\\\nnext")).toEqual([
      { type: "strong", children: [{ type: "text", text: "bold" }] },
      { type: "text", text: " " },
      { type: "em", children: [{ type: "text", text: "it" }] },
      { type: "text", text: " " },
      { type: "em", children: [{ type: "text", text: "also" }] },
      { type: "text", text: " " },
      { type: "strike", children: [{ type: "text", text: "gone" }] },
      { type: "text", text: " " },
      { type: "code", text: "x = 1" },
      { type: "break" },
      { type: "text", text: "next" },
    ]);
  });

  it("nests strong inside emphasis for triple delimiters", () => {
    expect(parseInline("***both***")).toEqual([
      { type: "em", children: [{ type: "strong", children: [{ type: "text", text: "both" }] }] },
    ]);
  });

  it("renders unclosed delimiters literally without swallowing the rest", () => {
    expect(parseInline("**still streaming and more text")).toEqual([
      { type: "text", text: "**still streaming and more text" },
    ]);
    expect(parseInline("a `partial code span")).toEqual([
      { type: "text", text: "a `partial code span" },
    ]);
    expect(parseInline("*one **two")).toEqual([{ type: "text", text: "*one **two" }]);
    expect(parseInline("**done** and **open")).toEqual([
      { type: "strong", children: [{ type: "text", text: "done" }] },
      { type: "text", text: " and **open" },
    ]);
  });

  it("leaves snake_case words and single tildes alone", () => {
    expect(parseInline("call snake_case_name in ~5 minutes")).toEqual([
      { type: "text", text: "call snake_case_name in ~5 minutes" },
    ]);
  });

  it("keeps backslash escapes literal", () => {
    expect(parseInline("\\*not em\\* and \\[not a link\\]")).toEqual([
      { type: "text", text: "*not em* and [not a link]" },
    ]);
  });

  it("links http, https, mailto, root-relative and hash targets", () => {
    const nodes = parseInline(
      "[a](https://example.com/x) [b](http://example.com) [c](mailto:hi@example.com) [d](/docs) [e](#top)",
    );
    expect(hrefs(nodes)).toEqual([
      "https://example.com/x",
      "http://example.com/",
      "mailto:hi@example.com",
      "/docs",
      "#top",
    ]);
    expect(nodes.filter((node) => node.type === "link").map((node) => node.external)).toEqual([
      true,
      true,
      false,
      false,
      false,
    ]);
  });

  it.each([
    "[x](javascript:alert(1))",
    "[x](JavaScript:alert(1))",
    "[x](  javascript:alert(1))",
    "[x](data:text/html,<script>alert(1)</script>)",
    "[x](vbscript:msgbox)",
    "[x](file:///etc/passwd)",
    "[x](relative/path)",
    "<javascript:alert(1)>",
    "![x](javascript:alert(1))",
  ])("keeps an unsafe link as plain text: %s", (text) => {
    const nodes = parseInline(text);
    expect(hrefs(nodes)).toEqual([]);
    expect(plainText(nodes)).toBe(text);
  });

  it("shows the source of an unsafe link instead of hiding the target", () => {
    expect(parseInline("[x](javascript:alert(1))")).toEqual([
      { type: "text", text: "[x](javascript:alert(1))" },
    ]);
  });

  it("autolinks bare and angle-bracket URLs without trailing punctuation", () => {
    const nodes = parseInline(
      "See https://example.com/a_b_c. Or (https://example.com/q) or <https://example.com/z>!",
    );
    expect(hrefs(nodes)).toEqual([
      "https://example.com/a_b_c",
      "https://example.com/q",
      "https://example.com/z",
    ]);
    expect(plainText(nodes)).toBe(
      "See https://example.com/a_b_c. Or (https://example.com/q) or https://example.com/z!",
    );
  });

  it("never nests a link inside a link", () => {
    const nodes = parseInline("[see https://a.example](https://b.example) [a [b](/b) c](/c)");
    expect(hrefs(nodes)).toEqual(["https://b.example/", "/b"]);
  });

  it("renders images as plain links to their target", () => {
    expect(parseInline("![diagram](https://example.com/d.png)")).toEqual([
      {
        type: "link",
        href: "https://example.com/d.png",
        external: true,
        children: [{ type: "text", text: "diagram" }],
      },
    ]);
  });
});

describe("safeHref", () => {
  it("rejects control characters and unknown schemes", () => {
    expect(safeHref("java\tscript:alert(1)")).toBeNull();
    expect(safeHref("javascript:alert(1)")).toBeNull();
    expect(safeHref("ftp://example.com")).toBeNull();
    expect(safeHref("//example.com")).toEqual({ href: "//example.com", external: true });
  });
});

describe("parseMarkdownSections", () => {
  it("pairs every top-level block with its exact source", () => {
    expect(
      parseMarkdownSections("# Title\n\nSome *text*\nmore\n\n- a\n- b").map(
        (section) => section.source,
      ),
    ).toEqual(["# Title", "Some *text*\nmore", "- a\n- b"]);
  });

  it("keeps earlier sections identical while a message streams", () => {
    const message = "Intro paragraph.\n\n```ts\nconst a = 1;\n```\n\nAfter the code.";
    const final = parseMarkdownSections(message);
    for (let length = 40; length < message.length; length += 1) {
      const partial = parseMarkdownSections(message.slice(0, length));
      expect(partial[0]).toEqual(final[0]);
    }
  });
});

describe("parser performance", () => {
  const sample = [
    "## Plan",
    "Here is **the plan** with `code`, a [link](https://example.com) and *emphasis*.",
    "- item one with ~~strike~~",
    "  - nested item",
    "1. first",
    "2. second",
    "> quoted line",
    "| a | b |",
    "|---|---|",
    "| 1 | 2 |",
    "```ts",
    "const value = compute(1, 2);",
    "```",
    "",
  ].join("\n");

  const inputs: Record<string, string> = {
    realistic: sample.repeat(Math.ceil(20_000 / sample.length)).slice(0, 20_000),
    openers: "*a ".repeat(7_000),
    closers: "a* ".repeat(7_000),
    underscores: "_a".repeat(10_000),
    brackets: "[".repeat(20_000),
    linkStarts: "[a](".repeat(5_000),
    backticks: "`` `".repeat(5_000),
    nestedQuotes: ">".repeat(20_000),
    indents: Array.from({ length: 150 }, (_, depth) => `${" ".repeat(depth * 2)}- item`).join("\n"),
    longLine: `${"x".repeat(19_000)} **`,
  };

  it.each(Object.keys(inputs))("parses 20k characters of %s quickly", (name) => {
    const text = inputs[name] ?? "";
    const started = performance.now();
    parseMarkdown(text);
    expect(performance.now() - started).toBeLessThan(500);
  });
});
