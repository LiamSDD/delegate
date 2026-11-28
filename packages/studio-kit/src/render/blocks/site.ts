import { motifArt } from "../art";
import {
  type BlockView,
  itemBoolean,
  itemText,
  linkTo,
  resolveLink,
  slotItems,
  slotText,
} from "../context";
import { html, type SafeHtml } from "../html";
import { icon, type IconId } from "../icons";
import {
  blockHeadingLevel,
  button,
  heading,
  initials,
  prose,
  section,
  sectionHead,
  tags,
  wrap,
} from "../parts";

function variantOf(view: BlockView): string {
  return view.block.variant ?? view.definition.variants[0] ?? "";
}

export function renderSectionNav(view: BlockView): SafeHtml {
  const items = slotItems(view, "items").flatMap((item) => {
    const link = linkTo(
      view.ctx,
      itemText(item, "target"),
      itemText(item, "label"),
      "k-section-nav-link",
    );
    return link === null ? [] : [html`<li>${link}</li>`];
  });
  const title = slotText(view, "heading");
  return section(
    view,
    wrap(
      html`<nav class="k-section-nav-inner" aria-labelledby="${view.block.id}_h">
        <p class="k-section-nav-title" id="${view.block.id}_h">${title}</p>
        <ul>
          ${items}
        </ul>
      </nav>`,
    ),
  );
}

export function renderHero(view: BlockView): SafeHtml {
  const variant = variantOf(view);
  const eyebrow = slotText(view, "eyebrow");
  const subline = slotText(view, "subline");
  const actions = [
    button(view, "ctaLabel", "ctaHref"),
    button(view, "secondaryLabel", "secondaryHref", "quiet"),
  ];
  const copy = html`<div class="k-hero-copy">
    ${eyebrow === "" ? null : html`<p class="k-eyebrow">${eyebrow}</p>`}${heading(
      view,
      slotText(view, "headline"),
      blockHeadingLevel(view),
      "k-display",
    )}${subline === "" ? null : html`<p class="k-hero-lead">${subline}</p>`}${
      actions.some((action) => action !== null)
        ? html`<div class="k-actions">${actions}</div>`
        : null
    }
  </div>`;
  const art =
    variant === "split"
      ? html`<div class="k-hero-art">${motifArt(slotText(view, "motif"))}</div>`
      : null;
  return section(view, wrap(html`<div class="k-hero-grid">${copy}${art}</div>`));
}

export function renderPageHeader(view: BlockView): SafeHtml {
  const eyebrow = slotText(view, "eyebrow");
  const intro = slotText(view, "intro");
  return section(
    view,
    wrap(
      html`${eyebrow === "" ? null : html`<p class="k-eyebrow">${eyebrow}</p>`}${heading(
        view,
        slotText(view, "title"),
        blockHeadingLevel(view),
        "k-title",
      )}${intro === "" ? null : html`<p class="k-lead">${intro}</p>`}`,
    ),
  );
}

export function renderAnnouncement(view: BlockView): SafeHtml {
  const label = slotText(view, "linkLabel");
  const link =
    label === ""
      ? null
      : linkTo(
          view.ctx,
          slotText(view, "linkHref"),
          html`<span>${label}</span>${icon("arrow-right")}`,
          "k-announce-link",
        );
  return section(
    view,
    wrap(html`<p class="k-announce"><span>${slotText(view, "text")}</span>${link}</p>`),
  );
}

export function renderFeatures(view: BlockView): SafeHtml {
  const fallbackIcons: IconId[] = ["check", "clock", "heart", "shield", "star", "leaf"];
  const items = slotItems(view, "items").map(
    (item, index) =>
      html`<li class="k-feature">
        <span class="k-feature-icon"
          >${icon(itemText(item, "icon"), fallbackIcons[index % fallbackIcons.length])}</span
        >
        <h3 class="k-h3">${itemText(item, "title")}</h3>
        <p>${itemText(item, "body")}</p>
      </li>`,
  );
  return section(
    view,
    wrap(
      html`${sectionHead(view)}
        <ul class="k-features" role="list">
          ${items}
        </ul>`,
    ),
  );
}

export function renderText(view: BlockView): SafeHtml {
  const variant = variantOf(view);
  const head = sectionHead(view);
  const body = prose(slotText(view, "body"));
  if (variant === "split")
    return section(view, wrap(html`<div class="k-text-split">${head}${body}</div>`));
  return section(view, wrap(html`${head}${body}`, variant === "narrow" ? "k-wrap--narrow" : ""));
}

export function renderSteps(view: BlockView): SafeHtml {
  const items = slotItems(view, "items").map(
    (item, index) =>
      html`<li class="k-step-item">
        <span class="k-step-number" aria-hidden="true">${index + 1}</span>
        <div>
          <h3 class="k-h3">${itemText(item, "title")}</h3>
          <p>${itemText(item, "body")}</p>
        </div>
      </li>`,
  );
  return section(
    view,
    wrap(
      html`${sectionHead(view)}
        <ol class="k-steps" role="list">
          ${items}
        </ol>`,
    ),
  );
}

export function renderFaq(view: BlockView): SafeHtml {
  const variant = variantOf(view);
  const items = slotItems(view, "items");
  const body =
    variant === "list"
      ? html`<dl class="k-faq-list">
          ${items.map(
            (item) =>
              html`<div class="k-faq-row">
                <dt class="k-h3">${itemText(item, "question")}</dt>
                <dd>${prose(itemText(item, "answer"))}</dd>
              </div>`,
          )}
        </dl>`
      : html`<div class="k-faq">
          ${items.map(
            (item) =>
              html`<details class="k-faq-item">
                <summary><span>${itemText(item, "question")}</span>${icon("plus")}</summary>
                ${prose(itemText(item, "answer"), "k-prose k-faq-answer")}
              </details>`,
          )}
        </div>`;
  return section(view, wrap(html`<div class="k-faq-layout">${sectionHead(view)}${body}</div>`));
}

export function renderCtaBand(view: BlockView): SafeHtml {
  const body = slotText(view, "body");
  return section(
    view,
    wrap(
      html`<div class="k-cta">
        <div class="k-cta-copy">
          ${heading(view, slotText(view, "heading"))}${
            body === "" ? null : html`<p class="k-lead">${body}</p>`
          }
        </div>
        <div class="k-actions">${button(view, "ctaLabel", "ctaHref")}</div>
      </div>`,
    ),
  );
}

export function renderSplit(view: BlockView): SafeHtml {
  const points = slotItems(view, "points").map(
    (item) => html`<li>${icon("check")}<span>${itemText(item, "text")}</span></li>`,
  );
  return section(
    view,
    wrap(
      html`<div class="k-split-grid">
        <div class="k-split-copy">
          ${sectionHead(view)}${prose(slotText(view, "body"))}${
            points.length === 0
              ? null
              : html`<ul class="k-points" role="list">
                  ${points}
                </ul>`
          }
        </div>
        <div class="k-split-art">${motifArt(slotText(view, "motif"))}</div>
      </div>`,
    ),
  );
}

export function renderProjects(view: BlockView): SafeHtml {
  const items = slotItems(view, "items").map((item) => {
    const title = itemText(item, "title");
    const link = linkTo(view.ctx, itemText(item, "href"), title, "k-card-link");
    const meta = itemText(item, "meta");
    return html`<li class="k-project">
      <article>
        ${meta === "" ? null : html`<p class="k-meta">${meta}</p>`}
        <h3 class="k-h3">${link ?? title}</h3>
        <p>${itemText(item, "summary")}</p>
        ${tags(itemText(item, "tags"))}
      </article>
    </li>`;
  });
  return section(
    view,
    wrap(
      html`${sectionHead(view)}
        <ul class="k-projects" role="list">
          ${items}
        </ul>`,
    ),
  );
}

export function renderTeam(view: BlockView): SafeHtml {
  const members = slotItems(view, "members").map((item) => {
    const bio = itemText(item, "bio");
    return html`<li class="k-person">
      <span class="k-avatar" aria-hidden="true">${initials(itemText(item, "name"))}</span>
      <div>
        <h3 class="k-h3">${itemText(item, "name")}</h3>
        <p class="k-meta">${itemText(item, "role")}</p>
        ${bio === "" ? null : html`<p>${bio}</p>`}
      </div>
    </li>`;
  });
  return section(
    view,
    wrap(
      html`${sectionHead(view)}
        <ul class="k-team" role="list">
          ${members}
        </ul>`,
    ),
  );
}

export function renderContactDetails(view: BlockView): SafeHtml {
  const rows: SafeHtml[] = [];
  const email = resolveLink(view.ctx, slotText(view, "email"));
  if (email !== null && email.kind === "mailto")
    rows.push(
      html`<div class="k-detail">
        <dt>${icon("mail")}<span>E-mail</span></dt>
        <dd>${linkTo(view.ctx, slotText(view, "email"), email.href.slice(7), "k-link")}</dd>
      </div>`,
    );
  const phone = resolveLink(view.ctx, slotText(view, "phone"));
  if (phone !== null && phone.kind === "tel")
    rows.push(
      html`<div class="k-detail">
        <dt>${icon("phone")}<span>Phone</span></dt>
        <dd>${linkTo(view.ctx, slotText(view, "phone"), phone.href.slice(4), "k-link")}</dd>
      </div>`,
    );
  const area = slotText(view, "area");
  if (area !== "")
    rows.push(
      html`<div class="k-detail">
        <dt>${icon("pin")}<span>Where</span></dt>
        <dd>${area}</dd>
      </div>`,
    );
  const hours = slotItems(view, "hours");
  const hoursTable =
    hours.length === 0
      ? null
      : html`<table class="k-hours">
          <caption>
            Hours
          </caption>
          <tbody>
            ${hours.map(
              (item) =>
                html`<tr>
                  <th scope="row">${itemText(item, "day")}</th>
                  <td>${itemText(item, "time")}</td>
                </tr>`,
            )}
          </tbody>
        </table>`;
  return section(
    view,
    wrap(
      html`<div class="k-contact">
        ${sectionHead(view)}
        <div class="k-contact-body">
          ${rows.length === 0 ? null : html`<dl class="k-details">${rows}</dl>`}${hoursTable}
        </div>
      </div>`,
    ),
  );
}

export function renderTimeline(view: BlockView): SafeHtml {
  const items = slotItems(view, "items").map((item) => {
    const org = itemText(item, "org");
    const body = itemText(item, "body");
    return html`<li class="k-timeline-item">
      <p class="k-timeline-period">${itemText(item, "period")}</p>
      <div>
        <h3 class="k-h3">${itemText(item, "title")}</h3>
        ${org === "" ? null : html`<p class="k-meta">${org}</p>`}${body === "" ? null : html`<p>${body}</p>`}
      </div>
    </li>`;
  });
  return section(
    view,
    wrap(
      html`${sectionHead(view)}
        <ol class="k-timeline" role="list">
          ${items}
        </ol>`,
    ),
  );
}

export function renderArticles(view: BlockView): SafeHtml {
  const items = slotItems(view, "items").map((item) => {
    const title = itemText(item, "title");
    const date = itemText(item, "date");
    const link = linkTo(view.ctx, itemText(item, "href"), title, "k-card-link");
    return html`<li class="k-article">
      <article>
        ${date === "" ? null : html`<p class="k-meta">${date}</p>`}
        <h3 class="k-h3">${link ?? title}</h3>
        <p>${itemText(item, "summary")}</p>
      </article>
    </li>`;
  });
  return section(
    view,
    wrap(
      html`${sectionHead(view)}
        <ul class="k-articles" role="list">
          ${items}
        </ul>`,
    ),
  );
}

export function renderTestimonials(view: BlockView): SafeHtml {
  const items = slotItems(view, "items").map((item) => {
    const detail = itemText(item, "detail");
    return html`<li>
      <figure class="k-quote">
        <blockquote><p>${itemText(item, "quote")}</p></blockquote>
        <figcaption>
          <span class="k-avatar k-avatar--small" aria-hidden="true"
            >${initials(itemText(item, "name"))}</span
          ><span
            ><strong>${itemText(item, "name")}</strong
            >${detail === "" ? null : html`<span class="k-meta">${detail}</span>`}</span
          >
        </figcaption>
      </figure>
    </li>`;
  });
  return section(
    view,
    wrap(
      html`${sectionHead(view)}
        <ul class="k-quotes" role="list">
          ${items}
        </ul>`,
    ),
  );
}

export function renderLogos(view: BlockView): SafeHtml {
  const names = slotItems(view, "names").map((item) => html`<li>${itemText(item, "name")}</li>`);
  return section(
    view,
    wrap(
      html`${sectionHead(view, { align: "center" })}
        <ul class="k-logos" role="list">
          ${names}
        </ul>`,
    ),
  );
}

export function renderStats(view: BlockView): SafeHtml {
  const items = slotItems(view, "items").map((item) => {
    const note = itemText(item, "note");
    return html`<div class="k-stat">
      <dt>${itemText(item, "label")}</dt>
      <dd>
        <span class="k-stat-value">${itemText(item, "value")}</span>${
          note === "" ? null : html`<span class="k-meta">${note}</span>`
        }
      </dd>
    </div>`;
  });
  return section(
    view,
    wrap(
      html`${sectionHead(view)}
        <dl class="k-stats">${items}</dl>`,
    ),
  );
}

function lines(text: string): string[] {
  return text
    .split("\n")
    .map((line) => line.replace(/^[-*•]\s*/, "").trim())
    .filter((line) => line !== "")
    .slice(0, 12);
}

export function renderPricing(view: BlockView): SafeHtml {
  const cta = button(view, "ctaLabel", "ctaHref");
  const tiers = slotItems(view, "tiers").map((item) => {
    const period = itemText(item, "period");
    const description = itemText(item, "description");
    const features = lines(itemText(item, "features"));
    return html`<li class="k-tier${itemBoolean(item, "highlight") ? " k-tier--highlight" : ""}">
      <h3 class="k-h3">${itemText(item, "name")}</h3>
      <p class="k-price">
        <span class="k-price-value">${itemText(item, "price")}</span>${
          period === "" ? null : html`<span class="k-price-period">${period}</span>`
        }
      </p>
      ${description === "" ? null : html`<p class="k-meta">${description}</p>`}${
        features.length === 0
          ? null
          : html`<ul class="k-points" role="list">
              ${features.map((line) => html`<li>${icon("check")}<span>${line}</span></li>`)}
            </ul>`
      }${cta}
    </li>`;
  });
  const note = slotText(view, "note");
  return section(
    view,
    wrap(
      html`${sectionHead(view)}
        <ul class="k-tiers" role="list">
          ${tiers}
        </ul>
        ${note === "" ? null : html`<p class="k-smallprint">${note}</p>`}`,
    ),
  );
}

export function renderPriceList(view: BlockView): SafeHtml {
  const items = slotItems(view, "items").map((item) => {
    const description = itemText(item, "description");
    const duration = itemText(item, "duration");
    return html`<li class="k-price-row">
      <div class="k-price-row-main">
        <h3 class="k-h3">${itemText(item, "name")}</h3>
        <span class="k-leader" aria-hidden="true"></span
        ><span class="k-price-value">${itemText(item, "price")}</span>
      </div>
      ${
        description === "" && duration === ""
          ? null
          : html`<p class="k-meta">
              ${description}${description !== "" && duration !== "" ? " · " : ""}${duration}
            </p>`
      }
    </li>`;
  });
  const note = slotText(view, "note");
  return section(
    view,
    wrap(
      html`${sectionHead(view)}
        <ul class="k-price-list" role="list">
          ${items}
        </ul>
        ${note === "" ? null : html`<p class="k-smallprint">${note}</p>`}`,
    ),
  );
}

export function renderFooterBlock(view: BlockView): SafeHtml {
  const note = slotText(view, "note");
  const smallprint = slotText(view, "smallprint");
  const links = slotItems(view, "links").flatMap((item) => {
    const link = linkTo(view.ctx, itemText(item, "href"), itemText(item, "label"), "k-footer-link");
    return link === null ? [] : [html`<li>${link}</li>`];
  });
  return html`<div
    class="k-footer-block k-footer-block--${variantOf(view)}"
    id="${view.block.id}"
    data-block-id="${view.block.id}"
    data-block-type="footer"
    data-source="${view.block.source}"
  >
    ${note === "" ? null : prose(note, "k-prose k-footer-note")}${
      links.length === 0
        ? null
        : html`<ul class="k-footer-links" role="list">
            ${links}
          </ul>`
    }${smallprint === "" ? null : html`<p class="k-smallprint">${smallprint}</p>`}
  </div>`;
}
