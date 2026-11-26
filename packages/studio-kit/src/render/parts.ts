import { KIT_COPY } from "../runtime/copy";
import { type BlockView, boundCollection, headingId, linkTo, slotText } from "./context";
import { html, join, type HtmlPart, type SafeHtml } from "./html";

export function prose(text: string, className = "k-prose"): SafeHtml {
  const chunks = text
    .replace(/\r\n?/g, "\n")
    .split(/\n[ \t]*\n/)
    .map((chunk) => chunk.trim())
    .filter((chunk) => chunk !== "");
  const parts = chunks.map((chunk) => {
    const lines = chunk.split("\n").map((line) => line.trim());
    if (lines.every((line) => /^[-*•] /.test(line)))
      return html`<ul>
        ${lines.map((line) => html`<li>${line.slice(2)}</li>`)}
      </ul>`;
    return html`<p>
      ${join(
        lines.map((line) => html`${line}`),
        html`<br />`,
      )}
    </p>`;
  });
  return html`<div class="${className}">${parts}</div>`;
}

export function heading(
  view: BlockView,
  text: string,
  level: 1 | 2 | 3 = 2,
  className = "k-h2",
): SafeHtml | null {
  if (text === "") return null;
  const id = headingId(view);
  if (level === 1) return html`<h1 class="${className}" id="${id}">${text}</h1>`;
  if (level === 3) return html`<h3 class="${className}" id="${id}">${text}</h3>`;
  return html`<h2 class="${className}" id="${id}">${text}</h2>`;
}

export function blockHeadingLevel(view: BlockView): 1 | 2 {
  return view.ctx.headingLevel.get(view.block.id) ?? 2;
}

export function sectionHead(
  view: BlockView,
  options: { eyebrow?: string; heading?: string; intro?: string; align?: "start" | "center" } = {},
): SafeHtml | null {
  const eyebrow = options.eyebrow ?? slotText(view, "eyebrow");
  const title = options.heading ?? slotText(view, "heading");
  const intro = options.intro ?? slotText(view, "intro");
  if (eyebrow === "" && title === "" && intro === "") return null;
  const align = options.align === "center" ? " k-head--center" : "";
  return html`<div class="k-head${align}">
    ${eyebrow === "" ? null : html`<p class="k-eyebrow">${eyebrow}</p>`}${heading(view, title)}${
      intro === "" ? null : html`<p class="k-lead">${intro}</p>`
    }
  </div>`;
}

const ROW_BLOCKS = new Set(["records", "board", "calendar", "checklist", "directory-list"]);

export function showsSample(view: BlockView): boolean {
  if (view.block.sample === true) return true;
  return ROW_BLOCKS.has(view.block.type) && boundCollection(view)?.sample === true;
}

export function sampleRibbon(view: BlockView): SafeHtml | null {
  if (!showsSample(view)) return null;
  return html`<p class="k-sample"><span class="k-sample-badge">${KIT_COPY.sample}</span></p>`;
}

export function button(
  view: BlockView,
  labelSlot: string,
  hrefSlot: string,
  variant: "primary" | "quiet" = "primary",
): SafeHtml | null {
  const label = slotText(view, labelSlot);
  const href = slotText(view, hrefSlot);
  if (label === "" || href === "") return null;
  const className = variant === "primary" ? "k-btn" : "k-btn k-btn--quiet";
  return linkTo(view.ctx, href, html`<span>${label}</span>`, className);
}

export function section(view: BlockView, inner: HtmlPart, extraClass = ""): SafeHtml {
  const { block, definition } = view;
  const variant = block.variant ?? definition.variants[0] ?? "default";
  const hasHeading = join([inner]).value.includes(`id="${headingId(view)}"`);
  const classes = `k-block k-b-${block.type} k-b-${block.type}--${variant}${extraClass === "" ? "" : ` ${extraClass}`}`;
  return html`<section
    class="${classes}"
    id="${block.id}"
    data-block-id="${block.id}"
    data-block-type="${block.type}"
    data-source="${block.source}"
    ${
      showsSample(view) ? html` data-sample="true"` : null
    }${hasHeading ? html` aria-labelledby="${headingId(view)}"` : null}
  >
    ${sampleRibbon(view)}${inner}
  </section>`;
}

export function wrap(inner: HtmlPart, extraClass = ""): SafeHtml {
  return html`<div class="k-wrap${extraClass === "" ? "" : ` ${extraClass}`}">${inner}</div>`;
}

export function tags(text: string): SafeHtml | null {
  const values = text
    .split(",")
    .map((value) => value.trim())
    .filter((value) => value !== "")
    .slice(0, 6);
  if (values.length === 0) return null;
  return html`<ul class="k-tags">
    ${values.map((value) => html`<li>${value.slice(0, 32)}</li>`)}
  </ul>`;
}

export function initials(name: string): string {
  const small = new Set(["a", "an", "and", "at", "by", "for", "in", "of", "on", "the", "to", "&"]);
  const words = name
    .replace(/[^\p{L}\p{N}\s&'-]/gu, " ")
    .split(/[\s-]+/)
    .filter((word) => word !== "" && !small.has(word.toLowerCase()));
  const letters = words.slice(0, 2).map((word) => Array.from(word)[0] ?? "");
  return letters.join("").toUpperCase() || "·";
}
