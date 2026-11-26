import { describe, expect, it } from "vitest";

import { parseHtmlDocument } from "./document";
import { decodeEntities, tokenizeHtml } from "./tokenizer";

function tags(source: string): string[] {
  return tokenizeHtml(source).tokens.flatMap((token) =>
    token.kind === "start" ? [token.name] : token.kind === "end" ? [`/${token.name}`] : [],
  );
}

describe("tokenizeHtml", () => {
  it("reads tags, attributes and text", () => {
    const { tokens, errors } = tokenizeHtml('<p class="a" data-x=1 hidden>Hi &amp; bye</p>');
    expect(errors).toEqual([]);
    expect(tokens[0]).toMatchObject({
      kind: "start",
      name: "p",
      attrs: [
        { name: "class", value: "a" },
        { name: "data-x", value: "1" },
        { name: "hidden", value: "", raw: null },
      ],
    });
    expect(tokens[1]).toMatchObject({ kind: "text", text: "Hi & bye" });
  });

  it("decodes numeric and named entities the way a browser does, so encoded schemes are seen", () => {
    expect(decodeEntities("jav&#x61;script&colon;alert(1)")).toBe("javascript:alert(1)");
    expect(decodeEntities("&#106;&#97;va")).toBe("java");
    expect(decodeEntities("&unknown; &#0;")).toBe("&unknown; \ufffd");
  });

  it("keeps script and style contents as raw text, including markup inside them", () => {
    const { tokens } = tokenizeHtml(
      "<script>if (a<b) document.write('<img src=x>')</script><p>x</p>",
    );
    expect(tags("<script>if (a<b) x('<img>')</script><p>x</p>")).toEqual([
      "script",
      "/script",
      "p",
      "/p",
    ]);
    expect(tokens[1]).toMatchObject({ kind: "text", raw: true });
  });

  it("treats <script/> as an opening tag, as browsers do", () => {
    expect(tags("<script/>alert(1)</script>")).toEqual(["script", "/script"]);
    const { tokens } = tokenizeHtml("<script/>alert(1)</script>");
    expect(tokens[1]).toMatchObject({ kind: "text", text: "alert(1)", raw: true });
  });

  it("parses markup inside SVG style and title, which browsers run as elements", () => {
    expect(tags("<svg><style><img src=x onerror=alert(1)></style></svg>")).toEqual([
      "svg",
      "style",
      "img",
      "/style",
      "/svg",
    ]);
  });

  it("reports cut-off tags, unterminated comments, repeated attributes and bare <", () => {
    expect(tokenizeHtml("<p").errors[0]?.message).toMatch(/cut off/);
    expect(tokenizeHtml("<!-- open").errors[0]?.message).toMatch(/never closed/);
    expect(tokenizeHtml('<a href="x" href="y">').errors[0]?.message).toMatch(/repeats/);
    expect(tokenizeHtml("1 < 2").errors[0]?.message).toMatch(/bare </);
  });
});

describe("parseHtmlDocument", () => {
  it("builds the element tree with block ownership and text with element boundaries", () => {
    const doc = parseHtmlDocument(
      '<main><section id="hero" data-block="hero"><h1>Pa<b>ws</b></h1><td>a</td><td>b</td></section></main>',
    );
    const heading = doc.byName("h1")[0];
    const section = doc.byName("section")[0];
    if (heading === undefined || section === undefined) throw new Error("missing");
    expect(heading.block).toBe(section.index);
    expect(doc.textOf(heading)).toBe("Paws");
    expect(doc.textOf(section)).toBe("Paws a b");
    expect(doc.children(section).map((element) => element.name)).toEqual(["h1", "td", "td"]);
    expect(doc.ids.get("hero")).toBe(section.index);
  });

  it("reports misnesting, stray and unclosed tags, nested links and duplicate ids", () => {
    const messages = (source: string) =>
      parseHtmlDocument(source)
        .errors.map((error) => error.message)
        .join("\n");
    expect(messages("<b><i></b></i>")).toMatch(/closes <i> before/);
    expect(messages("</div>")).toMatch(/no matching opening tag/);
    expect(messages("<div>")).toMatch(/never closed/);
    expect(messages('<a href="#a"><a href="#b">x</a></a>')).toMatch(/inside a <a>/);
    expect(messages("<div/>")).toMatch(/not self-closing/);
    expect(parseHtmlDocument('<p id="x"></p><p id="x"></p>').duplicateIds).toEqual(["x"]);
  });
});
