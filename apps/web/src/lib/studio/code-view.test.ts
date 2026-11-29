import { describe, expect, it } from "vitest";

import { diffStats, fileTree, formatMarkup, lineDiff, searchFiles } from "./code-view";

describe("the code view", () => {
  it("lists folders before files, each folder once, in a stable order", () => {
    const rows = fileTree(["index.html", "assets/kit.js", "about/index.html", "assets/kit.css"]);
    expect(rows.map((row) => `${row.kind}:${row.path}:${String(row.depth)}`)).toEqual([
      "folder:about:0",
      "file:about/index.html:1",
      "folder:assets:0",
      "file:assets/kit.css:1",
      "file:assets/kit.js:1",
      "file:index.html:0",
    ]);
  });

  it("finds a phrase in every file, case-insensitively, with the line and the match position", () => {
    const { hits, truncated } = searchFiles(
      [
        { path: "index.html", content: "<h1>Happy dogs</h1>\n<p>Book a walk</p>" },
        { path: "assets/kit.js", content: "const walk = 1;" },
      ],
      "WALK",
    );
    expect(truncated).toBe(false);
    expect(hits.map((hit) => [hit.path, hit.line])).toEqual([
      ["index.html", 2],
      ["assets/kit.js", 1],
    ]);
    const first = hits[0];
    expect(first?.text.slice(first.start, first.end)).toBe("walk");
    expect(searchFiles([{ path: "a", content: "x" }], "   ").hits).toEqual([]);
  });

  it("lays compact kit HTML out one element per line, keeping scripts and void tags intact", () => {
    const html =
      '<!doctype html><html lang="en"><head><meta charset="utf-8" /><title>Paws &amp; Co</title><script>if (a < b) run();</script></head><body><main><h1>Hi</h1><img src="x.png" alt="Dog"></main></body></html>';
    expect(formatMarkup(html)).toBe(
      [
        "<!doctype html>",
        '<html lang="en">',
        "  <head>",
        '    <meta charset="utf-8" />',
        "    <title>",
        "      Paws &amp; Co",
        "    </title>",
        "    <script>",
        "      if (a < b) run();",
        "    </script>",
        "  </head>",
        "  <body>",
        "    <main>",
        "      <h1>",
        "        Hi",
        "      </h1>",
        '      <img src="x.png" alt="Dog">',
        "    </main>",
        "  </body>",
        "</html>",
        "",
      ].join("\n"),
    );
  });

  it("diffs two versions of a file line by line and refuses files too large to diff here", () => {
    const lines = lineDiff("a\nb\nc\nd", "a\nB\nc\nd\ne");
    expect(lines?.map((line) => `${line.kind[0] ?? ""}${line.text}`)).toEqual([
      "sa",
      "rb",
      "aB",
      "sc",
      "sd",
      "ae",
    ]);
    expect(lines === null ? null : diffStats(lines)).toEqual({ added: 2, removed: 1 });
    const big = Array.from({ length: 3_000 }, (_, index) => `line ${String(index)}`);
    expect(lineDiff(big.join("\n"), big.map((line) => `${line}!`).join("\n"))).toBeNull();
    expect(lineDiff("same", "same")).toEqual([{ kind: "same", text: "same", left: 1, right: 1 }]);
  });
});
