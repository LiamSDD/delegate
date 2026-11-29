import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { CodeBlock, COLLAPSED_CODE_LINES, Markdown } from "./markdown";

function html(text: string): string {
  return renderToStaticMarkup(<Markdown text={text} />);
}

function lines(count: number): string {
  return Array.from(
    { length: count },
    (_, index) => `const line${String(index + 1)} = ${String(index)};`,
  ).join("\n");
}

const count = (markup: string, text: string) => markup.split(text).length - 1;

describe("Markdown", () => {
  it("renders headings below the page outline with sans semibold styles", () => {
    const markup = html("# Plan\n## Steps\n### Detail\n#### Note\n##### Deep");
    expect(markup).toMatch(/<h3 class="[^"]*font-semibold[^"]*text-base[^"]*">Plan<\/h3>/);
    expect(markup).toMatch(/<h4 class="[^"]*text-base[^"]*">Steps<\/h4>/);
    expect(markup).toMatch(/<h5 class="[^"]*text-sm[^"]*">Detail<\/h5>/);
    expect(markup).toMatch(/<h6 class="[^"]*text-sm[^"]*">Note<\/h6>/);
    expect(markup).toMatch(/<h6 class="[^"]*">Deep<\/h6>/);
    expect(markup).not.toContain("font-serif");
  });

  it("renders paragraphs, inline styles and line breaks", () => {
    const markup = html("Some **bold**, *em*, ~~old~~ and `code`\nnext line");
    expect(markup).toContain('<strong class="font-semibold">bold</strong>');
    expect(markup).toContain("<em>em</em>");
    expect(markup).toContain("<del>old</del>");
    expect(markup).toMatch(/<code class="[^"]*bg-surface-2[^"]*font-mono[^"]*">code<\/code>/);
    expect(markup).toContain("<br/>next line");
  });

  it("renders unordered, ordered, nested and task lists", () => {
    const markup = html("- one\n  - nested\n- [x] done\n\n3. three\n4. four");
    expect(markup).toMatch(/<ul class="[^"]*list-disc[^"]*pl-5[^"]*marker:text-text-subtle/);
    expect(count(markup, "<ul")).toBe(2);
    expect(markup).toMatch(/<ol start="3" class="[^"]*list-decimal/);
    expect(markup).toContain('type="checkbox"');
    expect(markup).toContain('checked=""');
    expect(markup).toContain('aria-label="Done"');
  });

  it("renders blockquotes, tables with alignment and rules", () => {
    const markup = html("> quoted\n\n| a | b |\n|:--|--:|\n| 1 | 2 |\n\n---");
    expect(markup).toMatch(
      /<blockquote class="[^"]*border-l-2[^"]*border-border-strong[^"]*text-text-muted/,
    );
    expect(markup).toContain('<div class="table-wrap"><table class="table-ui">');
    expect(markup).toContain('<th scope="col" class="text-left">a</th>');
    expect(markup).toContain('<td class="text-right">2</td>');
    expect(markup).toContain('<hr class="border-border"/>');
  });

  it("opens external links in a new tab and keeps local links in place", () => {
    const markup = html("[docs](https://example.com/docs) and [top](#top) and [home](/)");
    expect(markup).toContain(
      '<a href="https://example.com/docs" target="_blank" rel="noopener noreferrer nofollow"',
    );
    expect(markup).toMatch(/<a href="#top" class="link[^"]*">top<\/a>/);
    expect(markup).toMatch(/<a href="\/" class="link[^"]*">home<\/a>/);
  });

  it("never renders a javascript, data or vbscript href", () => {
    const markup = html(
      "[x](javascript:alert(1)) [y](data:text/html,hi) [z](vbscript:msgbox) <javascript:alert(2)> ![i](javascript:alert(3))",
    );
    expect(markup).not.toMatch(/href="(?:javascript|data|vbscript):/i);
    expect(markup).not.toContain("<a");
    expect(markup).toContain("[x](javascript:alert(1))");
  });

  it("escapes raw HTML instead of rendering it", () => {
    const markup = html('<script>alert("x")</script> <img src=x onerror=alert(1)>');
    expect(markup).not.toContain("<script>");
    expect(markup).not.toContain("<img");
    expect(markup).toContain("&lt;script&gt;");
  });

  it("keeps an unclosed fence streaming as an open code block", () => {
    const markup = html("Run this:\n```bash\npnpm install");
    expect(markup).toContain("Run this:");
    expect(markup).toMatch(/<figure[^>]*>/);
    expect(markup).toContain(">Bash</span>");
    expect(markup).toMatch(/<button type="button" disabled=""/);
  });

  it("keeps an unclosed strong marker literal", () => {
    expect(html("**not yet closed and more")).toContain("<p>**not yet closed and more</p>");
  });

  it("merges the caller's class names", () => {
    expect(renderToStaticMarkup(<Markdown text="hi" className="text-text-muted" />)).toMatch(
      /^<div class="[^"]*text-text-muted[^"]*"><p>hi<\/p><\/div>$/,
    );
  });
});

describe("CodeBlock", () => {
  it("shows the filename in mono, else the language name, else Code", () => {
    expect(renderToStaticMarkup(<CodeBlock code="x" lang="ts" filename="src/a.ts" />)).toContain(
      '<span class="min-w-0 truncate font-mono">src/a.ts</span>',
    );
    expect(renderToStaticMarkup(<CodeBlock code="x" lang="ts" />)).toContain(
      '<span class="min-w-0 truncate">TypeScript</span>',
    );
    expect(renderToStaticMarkup(<CodeBlock code="x" lang={null} />)).toContain(
      '<span class="min-w-0 truncate">Code</span>',
    );
  });

  it("colours tokens with the syntax classes and keeps the code text intact", () => {
    const markup = renderToStaticMarkup(<CodeBlock code={'const a = "b"; // c'} lang="ts" />);
    expect(markup).toContain('<span class="text-syntax-keyword">const</span>');
    expect(markup).toContain('<span class="text-syntax-string">&quot;b&quot;</span>');
    expect(markup).toContain('<span class="text-syntax-comment">// c</span>');
    expect(markup).toMatch(
      /<pre[^>]*class="[^"]*overflow-x-auto[^"]*font-mono[^"]*text-xs[^"]*leading-5/,
    );
  });

  it("offers a copy button that is enabled once the block is complete", () => {
    const markup = renderToStaticMarkup(<CodeBlock code="x" lang="ts" />);
    expect(markup).toMatch(/<button type="button" class="btn btn-ghost btn-xs[^"]*">/);
    expect(markup).toContain('<span aria-live="polite">Copy</span>');
  });

  it(`collapses blocks longer than ${String(COLLAPSED_CODE_LINES)} lines and shows the line count`, () => {
    const markup = renderToStaticMarkup(
      <CodeBlock code={lines(COLLAPSED_CODE_LINES + 7)} lang="ts" />,
    );
    expect(markup).toContain(`Show all ${String(COLLAPSED_CODE_LINES + 7)} lines`);
    expect(markup).toContain('aria-expanded="false"');
    expect(markup).toContain("max-height:23.125rem");
    expect(markup).toContain("overflow-y-hidden");
    expect(markup).not.toContain("gradient");
  });

  it(`leaves blocks of ${String(COLLAPSED_CODE_LINES)} lines or fewer expanded`, () => {
    const markup = renderToStaticMarkup(<CodeBlock code={lines(COLLAPSED_CODE_LINES)} lang="ts" />);
    expect(markup).not.toContain("Show all");
    expect(markup).not.toContain("max-height");
  });

  it("never collapses a block that is still streaming and disables copy", () => {
    const markup = renderToStaticMarkup(<CodeBlock code={lines(40)} lang="ts" open />);
    expect(markup).not.toContain("Show all");
    expect(markup).not.toContain("max-height");
    expect(markup).toMatch(/<button type="button" disabled=""/);
  });
});
