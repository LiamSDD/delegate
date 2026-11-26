import { type Page, type ProjectSpec } from "@delegate/studio";

import { KIT_COPY } from "../runtime/copy";
import { KIT_VERSION } from "../version";
import { pageFile, type RenderContext } from "./context";
import { html, type SafeHtml } from "./html";
import { icon } from "./icons";
import { initials } from "./parts";

export interface RenderedBlock {
  id: string;
  type: string;
  family: string;
  title: string;
  markup: SafeHtml;
}

function pageTitle(spec: ProjectSpec, page: Page): string {
  if (page.path === "/" || page.title.trim() === spec.name.trim()) return spec.name;
  return `${page.title} · ${spec.name}`;
}

function navLinks(ctx: RenderContext, className: string): SafeHtml {
  const pages = ctx.spec.pages.filter((page) => page.showInNav);
  return html`${pages.map((page) =>
    page.id === ctx.page.id
      ? html`<li>
          <a class="${className}" href="${ctx.root}${pageFile(page)}" aria-current="page"
            >${page.title}</a
          >
        </li>`
      : html`<li>
          <a class="${className}" href="${ctx.root}${pageFile(page)}">${page.title}</a>
        </li>`,
  )}`;
}

function header(ctx: RenderContext): SafeHtml {
  const pages = ctx.spec.pages.filter((page) => page.showInNav);
  const nav =
    pages.length < 2
      ? null
      : html`<button
            class="k-nav-toggle"
            type="button"
            aria-expanded="false"
            aria-controls="kit_nav"
            hidden
          >
            ${icon("list")}<span>${KIT_COPY.menu}</span>
          </button>
          <nav class="k-nav" id="kit_nav" aria-label="Main">
            <ul>
              ${navLinks(ctx, "k-nav-link")}
            </ul>
          </nav>`;
  return html`<header class="k-header">
    <div class="k-wrap k-header-inner">
      <a class="k-brand" href="${ctx.root}index.html"
        ><span class="k-brand-mark" aria-hidden="true">${initials(ctx.spec.name)}</span
        ><span class="k-brand-name">${ctx.spec.name}</span></a
      >${nav}
    </div>
  </header>`;
}

function docsNav(ctx: RenderContext, blocks: readonly RenderedBlock[]): SafeHtml {
  const pages = ctx.spec.pages.filter((page) => page.showInNav || page.id === ctx.page.id);
  const sections = blocks.filter(
    (block) =>
      block.title !== "" &&
      ["doc-section", "endpoint", "code-sample", "faq", "steps"].includes(block.type),
  );
  return html`<nav class="k-docs-nav" aria-label="Documentation">
    <ul>
      ${pages.map(
        (page) =>
          html`<li>
            <a
              class="k-docs-link"
              href="${ctx.root}${pageFile(page)}"
              ${page.id === ctx.page.id ? html` aria-current="page"` : null}
              >${page.title}</a
            >${
              page.id === ctx.page.id && sections.length > 0
                ? html`<ul>
                    ${sections.map((block) => html`<li><a class="k-docs-sub" href="#${block.id}">${block.title}</a></li>`)}
                  </ul>`
                : null
            }
          </li>`,
      )}
    </ul>
  </nav>`;
}

function footer(ctx: RenderContext, footerBlock: SafeHtml | null): SafeHtml {
  if (footerBlock !== null)
    return html`<footer class="k-footer">
      <div class="k-wrap k-footer-inner">
        <p class="k-footer-name">${ctx.spec.name}</p>
        ${footerBlock}
      </div>
    </footer>`;
  const pages = ctx.spec.pages.filter((page) => page.showInNav);
  return html`<footer class="k-footer">
    <div class="k-wrap k-footer-inner">
      <p class="k-footer-name">${ctx.spec.name}</p>
      ${
        pages.length < 2
          ? null
          : html`<ul class="k-footer-links" role="list">
              ${navLinks(ctx, "k-footer-link")}
            </ul>`
      }
    </div>
  </footer>`;
}

export function renderPage(
  ctx: RenderContext,
  blocks: readonly RenderedBlock[],
  templates: readonly SafeHtml[],
  hasH1: boolean,
): string {
  const { spec, page, root } = ctx;
  const main = blocks.filter((block) => block.family !== "footer");
  const footerBlock = blocks.find((block) => block.family === "footer")?.markup ?? null;
  const docs = spec.archetype === "docs";
  const title = hasH1
    ? null
    : html`<div class="k-wrap k-page-title"><h1 class="k-title">${page.title}</h1></div>`;
  const content = html`${title}${main.map((block) => block.markup)}${templates}`;
  const body = docs
    ? html`<div class="k-wrap k-docs">
        <aside class="k-docs-side">${docsNav(ctx, main)}</aside>
        <div class="k-docs-main">${content}</div>
      </div>`
    : content;
  const document = html`<!doctype html>
    <html
      lang="${spec.language}"
      data-kit="${KIT_VERSION}"
      data-project="${spec.projectId}"
      data-page-id="${page.id}"
      data-page-path="${page.path}"
      data-root="${root}"
    >
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <meta name="generator" content="Delegate Studio kit ${KIT_VERSION}" />
        <title>${pageTitle(spec, page)}</title>
        <link rel="stylesheet" href="${root}assets/kit.css" />
        <script src="${root}assets/kit.js" defer></script>
      </head>
      <body class="k-body${docs ? " k-body--docs" : ""}">
        <a class="k-skip" href="#kit_main">${KIT_COPY.skip}</a>
        ${header(ctx)}
        <main class="k-main" id="kit_main" tabindex="-1">${body}</main>
        ${footer(ctx, footerBlock)}
      </body>
    </html> `;
  return document.value;
}
