import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { contrastRatio } from "@/lib/contrast";

import { codeLanguage, highlight, languageLabel, type TokenKind } from "./highlight";

function joined(code: string, lang: string | null): string {
  return highlight(code, lang)
    .map((token) => token.text)
    .join("");
}

function kindsOf(code: string, lang: string, needle: string): TokenKind[] {
  const start = code.indexOf(needle);
  if (start === -1) throw new Error(`Missing ${needle}`);
  const end = start + needle.length;
  const kinds = new Set<TokenKind>();
  let offset = 0;
  for (const token of highlight(code, lang)) {
    const tokenEnd = offset + token.text.length;
    if (tokenEnd > start && offset < end) kinds.add(token.kind);
    offset = tokenEnd;
  }
  return [...kinds];
}

function expectKinds(code: string, lang: string, expected: Record<string, TokenKind>): void {
  for (const [needle, kind] of Object.entries(expected)) {
    expect(kindsOf(code, lang, needle), needle).toEqual([kind]);
  }
}

function marked(code: string, lang: string): [TokenKind, string][] {
  return highlight(code, lang)
    .filter((token) => token.kind !== "plain" && token.text.trim() !== "")
    .map((token) => [token.kind, token.text]);
}

const SAMPLES: Record<string, string> = {
  ts: 'import { z } from "zod";\n// cap\nexport const limit: number = 0x2a; /* block */\nconst s = `a ${limit}`;\nfunction run<T>(value: T): T { return value; }\n',
  tsx: 'export function Card({ title }: Props) {\n  return (\n    <section className="card" data-open={open ? "yes" : "no"}>\n      <h2>{title}</h2>\n      {items.map((item) => <Item key={item.id} {...item} />)}\n      <>fragment</>\n    </section>\n  );\n}\n',
  json: '{\n  "name": "delegate",\n  "n": -1.5e3,\n  "ok": true,\n  "nothing": null,\n  "list": [1, "two"]\n}\n',
  css: '@media (min-width: 64rem) {\n  .card > a:hover, #main {\n    color: var(--accent);\n    margin: 0 -0.5rem 1px;\n    background: #fff url("x.png") !important;\n  }\n}\n/* done */\n',
  html: '<!doctype html>\n<!-- note -->\n<a href="/x" class=link data-on>Text &amp; more</a>\n<svg viewBox="0 0 10 10"><path d="M0 0"/></svg>\n',
  sh: '# install\n$ pnpm install --frozen-lockfile\nexport PATH="$HOME/.local/bin:$PATH"\nif [ -f .env ]; then echo ${NAME} "$USER" | grep -q ok && sudo rm -rf /tmp/x; fi\nFOO=bar node run.js\n',
  sql: "SELECT id, count(*) FROM runs WHERE name = 'a''b' -- once\n  AND created_at > now() /* recent */ LIMIT 10;\n",
  python:
    '@dataclass\nclass Run:\n    """Docs\n    more"""\n    def go(self, n=1.5):\n        return f"{n}" if n else None  # done\n',
  yaml: '---\nname: delegate # app\nport: 3000\nanchors: &base\n  enabled: true\nitems:\n  - name: "quoted"\n  - plain value\nurl: https://example.com/a:b\n',
  diff: "diff --git a/x.ts b/x.ts\n--- a/x.ts\n+++ b/x.ts\n@@ -1,2 +1,2 @@\n-const a = 1;\n+const a = 2;\n unchanged\n",
};

describe("highlight", () => {
  it.each(Object.entries(SAMPLES))("never changes the text of a %s block", (lang, code) => {
    expect(joined(code, lang)).toBe(code);
  });

  it.each(Object.entries(SAMPLES))(
    "keeps the text of every %s prefix while streaming",
    (lang, code) => {
      for (let length = 0; length <= code.length; length += 1) {
        const prefix = code.slice(0, length);
        expect(joined(prefix, lang)).toBe(prefix);
      }
    },
  );

  it("returns one plain token for unknown languages", () => {
    expect(highlight("fn main() {}", "rust")).toEqual([{ kind: "plain", text: "fn main() {}" }]);
    expect(highlight("a < b", null)).toEqual([{ kind: "plain", text: "a < b" }]);
  });

  it("marks TypeScript keywords, strings, comments, numbers and calls", () => {
    expectKinds(SAMPLES.ts ?? "", "ts", {
      import: "keyword",
      '"zod"': "string",
      "// cap": "comment",
      "/* block */": "comment",
      "0x2a": "number",
      "`a ${limit}`": "string",
      run: "function",
      return: "keyword",
    });
    expect(kindsOf(SAMPLES.ts ?? "", "ts", "<T>")).not.toContain("tag");
  });

  it("marks JSX tags, attributes and expressions, and keeps generics out of tags", () => {
    expectKinds(SAMPLES.tsx ?? "", "tsx", {
      "<section": "tag",
      className: "attr",
      '"card"': "string",
      "data-open": "attr",
      "<h2>": "tag",
      "</h2>": "tag",
      "<Item": "tag",
      "/>": "tag",
      "<>": "tag",
      fragment: "plain",
      "</section>": "tag",
      map: "function",
    });
    expectKinds("const [a, setA] = useState<string>(x);", "tsx", { "<": "punct", string: "plain" });
  });

  it("separates JSON keys from values", () => {
    expect(marked('{"a": "b", "n": 2, "t": true}', "json")).toEqual([
      ["punct", "{"],
      ["attr", '"a"'],
      ["punct", ":"],
      ["string", '"b"'],
      ["punct", ","],
      ["attr", '"n"'],
      ["punct", ":"],
      ["number", "2"],
      ["punct", ","],
      ["attr", '"t"'],
      ["punct", ":"],
      ["keyword", "true"],
      ["punct", "}"],
    ]);
  });

  it("marks CSS at-rules, selectors, properties, numbers and functions", () => {
    expectKinds(SAMPLES.css ?? "", "css", {
      "@media": "keyword",
      "min-width": "attr",
      "64rem": "number",
      ".card": "tag",
      "a:hover": "tag",
      "#main": "tag",
      color: "attr",
      var: "function",
      "--accent": "attr",
      "-0.5rem": "number",
      "#fff": "number",
      '"x.png"': "string",
      "!important": "keyword",
      "/* done */": "comment",
    });
  });

  it("marks HTML tags, attributes and values", () => {
    expectKinds(SAMPLES.html ?? "", "html", {
      "<!-- note -->": "comment",
      "<a": "tag",
      href: "attr",
      '"/x"': "string",
      "=": "punct",
      "Text &amp; more": "plain",
      "</a>": "tag",
      viewBox: "attr",
    });
    expectKinds(SAMPLES.html ?? "", "html", { link: "string" });
  });

  it("marks shell commands, variables, strings and comments", () => {
    expectKinds(SAMPLES.sh ?? "", "bash", {
      "# install": "comment",
      pnpm: "function",
      " install --frozen-lockfile": "plain",
      export: "keyword",
      '"$HOME/.local/bin:$PATH"': "string",
      "${NAME}": "attr",
      grep: "function",
      sudo: "function",
      rm: "function",
      FOO: "attr",
      node: "function",
      "run.js": "plain",
    });
    expect(marked("curl https://x.test/#frag", "sh")).toEqual([["function", "curl"]]);
  });

  it("marks SQL keywords in any case and keeps doubled quotes inside a string", () => {
    expectKinds(SAMPLES.sql ?? "", "sql", {
      SELECT: "keyword",
      count: "function",
      "'a''b'": "string",
      "-- once": "comment",
      LIMIT: "keyword",
      "10": "number",
    });
  });

  it("marks Python decorators, triple-quoted strings and f-strings", () => {
    expectKinds(SAMPLES.python ?? "", "py", {
      "@dataclass": "attr",
      '"""Docs\n    more"""': "string",
      def: "keyword",
      go: "function",
      "1.5": "number",
      'f"{n}"': "string",
      None: "keyword",
      "# done": "comment",
    });
  });

  it("marks YAML keys, scalars and comments", () => {
    expectKinds(SAMPLES.yaml ?? "", "yml", {
      name: "attr",
      "# app": "comment",
      "3000": "number",
      "&base": "keyword",
      true: "keyword",
      '"quoted"': "string",
      "plain value": "plain",
      url: "attr",
      "https://example.com/a:b": "plain",
    });
  });

  it("marks inserted and deleted diff lines", () => {
    expect(marked(SAMPLES.diff ?? "", "diff")).toEqual([
      ["comment", "diff --git a/x.ts b/x.ts"],
      ["comment", "--- a/x.ts"],
      ["comment", "+++ b/x.ts"],
      ["keyword", "@@ -1,2 +1,2 @@"],
      ["deleted", "-const a = 1;"],
      ["inserted", "+const a = 2;"],
    ]);
  });

  it("keeps an unclosed string or comment to the end of its line or block", () => {
    expect(highlight('const a = "open\nnext', "ts")).toContainEqual({
      kind: "string",
      text: '"open',
    });
    expect(highlight("/* open\nstill", "js").at(-1)).toEqual({
      kind: "comment",
      text: "/* open\nstill",
    });
  });

  it("highlights 20,000 characters of every language quickly and losslessly", () => {
    const hostile = [
      '"\\"\\"\\"',
      "'\\'",
      "`${",
      "/*",
      "<!--",
      "<a b=",
      "{{{{",
      "]]]]",
      "$((",
      "@@",
    ].join(" ");
    for (const [lang, sample] of Object.entries(SAMPLES)) {
      const code = (sample + hostile)
        .repeat(Math.ceil(20_000 / (sample.length + hostile.length)))
        .slice(0, 20_000);
      const started = performance.now();
      expect(joined(code, lang)).toBe(code);
      expect(performance.now() - started, lang).toBeLessThan(250);
    }
  });

  it("names languages for code block headers", () => {
    expect(languageLabel("ts")).toBe("TypeScript");
    expect(languageLabel("SH")).toBe("Shell");
    expect(languageLabel("rust")).toBe("rust");
    expect(languageLabel(null)).toBeNull();
    expect(codeLanguage("yml")).toBe("yaml");
    expect(codeLanguage("svg")).toBe("markup");
  });
});

describe("syntax colours", () => {
  const css = readFileSync(
    path.join(import.meta.dirname, "..", "..", "styles", "tokens.css"),
    "utf8",
  );
  const globals = readFileSync(
    path.join(import.meta.dirname, "..", "..", "app", "globals.css"),
    "utf8",
  );
  const kinds: TokenKind[] = [
    "keyword",
    "string",
    "comment",
    "number",
    "function",
    "tag",
    "attr",
    "punct",
    "inserted",
    "deleted",
  ];

  function theme(selector: string): Record<string, string> {
    const start = css.indexOf(`${selector} {`);
    if (start === -1) throw new Error(`Missing ${selector}`);
    const body = css.slice(start, css.indexOf("}", start));
    return Object.fromEntries(
      [...body.matchAll(/--([a-z0-9-]+):\s*(#[0-9a-f]{6});/gi)].map((match) => [
        match[1] ?? "",
        match[2] ?? "",
      ]),
    );
  }

  it.each(['[data-theme="light"]', '[data-theme="dark"]', ':root:not([data-theme="light"])'])(
    "meet WCAG AA on the code block surface in %s",
    (selector) => {
      const colours = theme(selector);
      for (const kind of kinds) {
        const colour = colours[`syntax-${kind}`];
        expect(colour, kind).toBeDefined();
        expect(contrastRatio(colour ?? "", colours.surface ?? ""), kind).toBeGreaterThanOrEqual(
          4.5,
        );
      }
    },
  );

  it("exposes every syntax colour as a Tailwind colour", () => {
    for (const kind of kinds)
      expect(globals).toContain(`--color-syntax-${kind}: var(--syntax-${kind});`);
  });
});
