import { type DesignSpec } from "@delegate/studio";

import { CODE_STACK, defaultAccent, FONT_STACKS, type FontId, THEMES, themeTokens } from "./tokens";

const RADII = { none: "0px", sm: "4px", md: "9px", lg: "16px" } as const;
const DENSITY = {
  compact: "clamp(2.25rem, 5vw, 3.75rem)",
  regular: "clamp(3.25rem, 7vw, 5.75rem)",
  airy: "clamp(4.25rem, 9vw, 7.5rem)",
} as const;

function isFont(value: string | undefined): value is FontId {
  return value !== undefined && Object.hasOwn(FONT_STACKS, value);
}

export function themeVariables(design: DesignSpec): string {
  const theme = themeTokens(design.themeId) ?? THEMES[0];
  if (theme === undefined) throw new Error("The kit has no themes");
  const accentId =
    design.accent !== undefined && Object.hasOwn(theme.accents, design.accent)
      ? design.accent
      : defaultAccent(theme);
  const accent = theme.accents[accentId];
  if (accent === undefined) throw new Error(`Theme ${theme.id} has no accents`);
  const font = FONT_STACKS[isFont(design.font) ? design.font : theme.font];
  const radius = RADII[design.radius ?? theme.radius];
  const density = DENSITY[design.density ?? "regular"];
  const lines = [
    `color-scheme: ${theme.mode};`,
    `--k-bg: ${theme.bg};`,
    `--k-surface: ${theme.surface};`,
    `--k-surface-2: ${theme.surface2};`,
    `--k-border: ${theme.border};`,
    `--k-border-strong: ${theme.borderStrong};`,
    `--k-text: ${theme.text};`,
    `--k-muted: ${theme.muted};`,
    `--k-note: ${theme.note};`,
    `--k-note-bg: ${theme.noteBg};`,
    `--k-danger: ${theme.danger};`,
    `--k-success: ${theme.success};`,
    `--k-accent: ${accent.accent};`,
    `--k-accent-fg: ${accent.accentFg};`,
    `--k-accent-soft: ${accent.accentSoft};`,
    `--k-font-body: ${font.body};`,
    `--k-font-heading: ${font.heading};`,
    `--k-font-code: ${CODE_STACK};`,
    `--k-heading-weight: ${font.headingWeight};`,
    `--k-tracking: ${font.tracking};`,
    `--k-radius: ${radius};`,
    `--k-radius-lg: calc(${radius} * 1.6);`,
    `--k-section: ${density};`,
    `--k-shadow: ${theme.mode === "dark" ? "0 1px 0 rgb(0 0 0 / 0.35), 0 12px 32px -12px rgb(0 0 0 / 0.6)" : "0 1px 0 rgb(20 20 20 / 0.04), 0 12px 32px -16px rgb(20 20 20 / 0.18)"};`,
  ];
  return `:root {\n  ${lines.join("\n  ")}\n}\n`;
}

export const COMPONENT_CSS = `
*, *::before, *::after { box-sizing: border-box; }
html { -webkit-text-size-adjust: 100%; text-size-adjust: 100%; scroll-behavior: smooth; scroll-padding-top: 5rem; }
body { margin: 0; background: var(--k-bg); color: var(--k-text); font-family: var(--k-font-body); font-size: 1.0625rem; line-height: 1.6; overflow-wrap: break-word; -webkit-font-smoothing: antialiased; text-rendering: optimizeLegibility; }
h1, h2, h3, p, li, dd, dt, blockquote, figcaption, summary, label, legend, td, th { overflow-wrap: anywhere; }
h1, h2, h3 { font-family: var(--k-font-heading); font-weight: var(--k-heading-weight); letter-spacing: var(--k-tracking); line-height: 1.12; margin: 0; text-wrap: balance; }
p { margin: 0; text-wrap: pretty; }
ul, ol { margin: 0; padding: 0; }
a { color: var(--k-accent); text-underline-offset: 0.18em; text-decoration-thickness: 1px; }
a:hover { text-decoration-thickness: 2px; }
button, input, select, textarea { font: inherit; color: inherit; }
:focus-visible { outline: 3px solid var(--k-accent); outline-offset: 2px; border-radius: 3px; }
code, pre { font-family: var(--k-font-code); }
svg { display: block; }
[hidden] { display: none !important; }
.k-visually-hidden { position: absolute !important; width: 1px; height: 1px; margin: -1px; padding: 0; overflow: hidden; clip: rect(0 0 0 0); clip-path: inset(50%); white-space: nowrap; border: 0; }
.k-skip { position: absolute; left: 1rem; top: -4rem; z-index: 50; padding: 0.6rem 1rem; background: var(--k-accent); color: var(--k-accent-fg); border-radius: var(--k-radius); font-weight: 600; text-decoration: none; }
.k-skip:focus { top: 1rem; }
.k-wrap { width: 100%; max-width: 74rem; margin: 0 auto; padding-inline: clamp(1.15rem, 4vw, 2.5rem); }
.k-wrap--narrow { max-width: 46rem; }
.k-wrap--doc { max-width: 52rem; }
.k-main { display: block; outline: none; }
.k-app > *, .k-docs > *, .k-form-layout > *, .k-hero-grid > *, .k-split-grid > *, .k-faq-layout > *, .k-contact > *, .k-text-split > *, .k-timeline-item > *, .k-agenda-item > * { min-width: 0; }
.k-main > .k-block:first-child, .k-docs-main > .k-block:first-child { padding-top: calc(var(--k-section) * 0.75); }
.k-block { position: relative; padding-block: calc(var(--k-section) / 2); }
.k-icon { width: 1.25rem; height: 1.25rem; fill: none; stroke: currentColor; stroke-width: 1.75; stroke-linecap: round; stroke-linejoin: round; flex: none; }
.k-eyebrow { color: var(--k-accent); font-size: 0.8rem; font-weight: 650; letter-spacing: 0.09em; text-transform: uppercase; margin-bottom: 0.9rem; }
.k-display { font-size: clamp(2.35rem, 5.6vw, 4.4rem); line-height: 1.04; }
.k-title { font-size: clamp(2rem, 4.4vw, 3.15rem); line-height: 1.08; }
.k-h2 { font-size: clamp(1.6rem, 3.1vw, 2.35rem); }
.k-h3 { font-size: 1.125rem; line-height: 1.3; letter-spacing: -0.01em; }
.k-lead { color: var(--k-muted); font-size: clamp(1.05rem, 1.6vw, 1.2rem); line-height: 1.55; max-width: 42rem; margin-top: 0.85rem; }
.k-meta { color: var(--k-muted); font-size: 0.9rem; }
.k-smallprint { color: var(--k-muted); font-size: 0.85rem; margin-top: 1.25rem; }
.k-empty { color: var(--k-muted); padding: 1.25rem; border: 1px dashed var(--k-border-strong); border-radius: var(--k-radius); text-align: center; margin-top: 1rem; }
.k-link { color: var(--k-accent); font-weight: 600; }
.k-head { margin-bottom: clamp(1.75rem, 3.5vw, 2.75rem); max-width: 46rem; }
.k-head--center { margin-inline: auto; text-align: center; }
.k-head--center .k-lead { margin-inline: auto; }
.k-prose { max-width: 42rem; }
.k-prose > * + * { margin-top: 1rem; }
.k-prose ul { padding-left: 1.25rem; }
.k-prose li + li { margin-top: 0.4rem; }
.k-sample { max-width: 74rem; margin: 0 auto 1rem; padding-inline: clamp(1.15rem, 4vw, 2.5rem); }
.k-sample-badge { display: inline-flex; align-items: center; gap: 0.4rem; padding: 0.28rem 0.7rem; border-radius: 999px; background: var(--k-note-bg); color: var(--k-note); font-size: 0.75rem; font-weight: 700; letter-spacing: 0.04em; text-transform: uppercase; border: 1px solid color-mix(in srgb, var(--k-note) 35%, transparent); }
.k-sample-badge::before { content: ""; width: 0.45rem; height: 0.45rem; border-radius: 50%; background: currentColor; }
.k-btn { display: inline-flex; align-items: center; justify-content: center; gap: 0.5rem; min-height: 2.9rem; padding: 0.7rem 1.3rem; border-radius: var(--k-radius); border: 1px solid var(--k-accent); background: var(--k-accent); color: var(--k-accent-fg); font-weight: 650; font-size: 1rem; line-height: 1.2; text-decoration: none; cursor: pointer; transition: transform 120ms ease, box-shadow 120ms ease; }
.k-btn:hover { box-shadow: 0 6px 18px -8px var(--k-accent); text-decoration: none; }
.k-btn:active { transform: translateY(1px); }
.k-btn--quiet { background: transparent; color: var(--k-text); border-color: var(--k-border-strong); }
.k-btn--quiet:hover { border-color: var(--k-text); box-shadow: none; }
.k-btn--small { min-height: 2.4rem; padding: 0.45rem 0.95rem; font-size: 0.925rem; }
.k-btn[disabled] { opacity: 0.55; cursor: not-allowed; }
.k-actions { display: flex; flex-wrap: wrap; gap: 0.75rem; margin-top: 1.75rem; }
.k-icon-btn { display: inline-grid; place-items: center; width: 2.25rem; height: 2.25rem; border-radius: var(--k-radius); border: 1px solid transparent; background: transparent; color: var(--k-muted); cursor: pointer; }
.k-icon-btn:hover { color: var(--k-text); border-color: var(--k-border); background: var(--k-surface-2); }
.k-icon-btn .k-icon { width: 1.05rem; height: 1.05rem; }
.k-chip { display: inline-block; padding: 0.15rem 0.6rem; border-radius: 999px; background: var(--k-accent-soft); color: var(--k-accent); font-size: 0.8rem; font-weight: 650; }
.k-tags { display: flex; flex-wrap: wrap; gap: 0.4rem; list-style: none; margin-top: 1rem; }
.k-tags li { padding: 0.15rem 0.55rem; border-radius: 999px; border: 1px solid var(--k-border-strong); color: var(--k-muted); font-size: 0.8rem; }

.k-header { position: sticky; top: 0; z-index: 20; background: color-mix(in srgb, var(--k-bg) 90%, transparent); -webkit-backdrop-filter: saturate(1.4) blur(12px); backdrop-filter: saturate(1.4) blur(12px); border-bottom: 1px solid var(--k-border); }
.k-header-inner { display: flex; align-items: center; justify-content: space-between; gap: 1rem; min-height: 4rem; }
.k-brand { display: inline-flex; align-items: center; gap: 0.65rem; color: var(--k-text); text-decoration: none; font-family: var(--k-font-heading); font-weight: var(--k-heading-weight); letter-spacing: var(--k-tracking); font-size: 1.05rem; min-width: 0; }
.k-brand-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.k-brand-mark { display: inline-grid; place-items: center; width: 2rem; height: 2rem; border-radius: calc(var(--k-radius) * 0.9); background: var(--k-accent); color: var(--k-accent-fg); font-size: 0.8rem; font-weight: 700; letter-spacing: 0.02em; flex: none; }
.k-nav ul { display: flex; flex-wrap: wrap; gap: 0.25rem; list-style: none; }
.k-nav-link { display: block; padding: 0.45rem 0.75rem; border-radius: var(--k-radius); color: var(--k-muted); text-decoration: none; font-size: 0.95rem; font-weight: 550; }
.k-nav-link:hover { color: var(--k-text); background: var(--k-surface-2); }
.k-nav-link[aria-current="page"] { color: var(--k-text); background: var(--k-surface-2); }
.k-nav-toggle { display: none; align-items: center; gap: 0.45rem; padding: 0.45rem 0.8rem; border: 1px solid var(--k-border-strong); border-radius: var(--k-radius); background: var(--k-surface); cursor: pointer; font-weight: 600; font-size: 0.925rem; }
@media (max-width: 47.99rem) {
  .k-js .k-nav-toggle { display: inline-flex; }
  .k-js .k-nav { display: none; position: absolute; left: 0; right: 0; top: 100%; background: var(--k-bg); border-bottom: 1px solid var(--k-border); padding: 0.5rem clamp(1.15rem, 4vw, 2.5rem) 1rem; box-shadow: var(--k-shadow); }
  .k-js .k-nav--open { display: block; }
  .k-js .k-nav ul { flex-direction: column; }
  .k-header-inner { position: relative; }
}
.k-page-title { padding-top: calc(var(--k-section) * 0.6); }

.k-footer { margin-top: calc(var(--k-section) / 2); border-top: 1px solid var(--k-border); background: var(--k-surface); }
.k-footer-inner { display: flex; flex-wrap: wrap; align-items: flex-start; justify-content: space-between; gap: 1.5rem 3rem; padding-block: 2.5rem 3rem; }
.k-footer-name { font-family: var(--k-font-heading); font-weight: var(--k-heading-weight); letter-spacing: var(--k-tracking); }
.k-footer-links { display: flex; flex-wrap: wrap; gap: 0.35rem 1.25rem; list-style: none; }
.k-footer-link { color: var(--k-muted); text-decoration: none; font-size: 0.95rem; }
.k-footer-link:hover { color: var(--k-text); text-decoration: underline; }
.k-footer-block { display: grid; gap: 1rem; flex: 1 1 22rem; max-width: 40rem; }
.k-footer-block--columns { grid-template-columns: repeat(auto-fit, minmax(12rem, 1fr)); max-width: none; }
.k-footer-note { color: var(--k-muted); font-size: 0.95rem; }

.k-hero-grid { display: grid; gap: clamp(2rem, 5vw, 4rem); align-items: center; }
.k-b-hero--split .k-hero-grid { grid-template-columns: minmax(0, 1.1fr) minmax(0, 0.9fr); }
.k-b-hero--centered .k-hero-copy { text-align: center; max-width: 52rem; margin-inline: auto; }
.k-b-hero--centered .k-actions { justify-content: center; }
.k-b-hero--centered .k-hero-lead { margin-inline: auto; }
.k-b-hero--minimal .k-display { max-width: 18ch; }
.k-hero-lead { color: var(--k-muted); font-size: clamp(1.1rem, 1.9vw, 1.3rem); line-height: 1.55; max-width: 38rem; margin-top: 1.25rem; }
.k-b-hero { padding-block: calc(var(--k-section) * 0.85) calc(var(--k-section) * 0.6); }
.k-main > .k-b-hero:first-child { padding-top: calc(var(--k-section) * 0.95); }
.k-hero-art .k-art, .k-split-art .k-art { width: 100%; height: auto; border-radius: var(--k-radius-lg); }
.k-art-1 { fill: var(--k-accent); }
.k-art-2 { fill: var(--k-accent-soft); }
.k-art-3 { fill: var(--k-surface-2); }
.k-art-surface { fill: var(--k-surface); stroke: var(--k-border-strong); stroke-width: 1.5; }
.k-art-line { fill: none; stroke: var(--k-border-strong); stroke-width: 2; }
.k-art-stroke { fill: none; stroke: var(--k-accent); stroke-width: 3; stroke-linecap: round; stroke-linejoin: round; }
@media (max-width: 36rem) { .k-hero-art { display: none; } }
@media (max-width: 52rem) { .k-b-hero--split .k-hero-grid { grid-template-columns: 1fr; } .k-hero-art { max-width: 30rem; } }

.k-b-page-header--band { background: var(--k-surface-2); border-bottom: 1px solid var(--k-border); margin-bottom: calc(var(--k-section) / 4); }
.k-b-page-header .k-lead { margin-top: 1rem; }
.k-announce { display: flex; flex-wrap: wrap; align-items: center; justify-content: center; gap: 0.5rem 1rem; padding: 0.7rem 1rem; border-radius: var(--k-radius); background: var(--k-accent-soft); color: var(--k-text); font-size: 0.95rem; text-align: center; }
.k-b-announcement { padding-block: 0.75rem; }
.k-b-announcement--card .k-announce { justify-content: space-between; text-align: left; border: 1px solid var(--k-border); background: var(--k-surface); padding: 1rem 1.25rem; }
.k-announce-link { display: inline-flex; align-items: center; gap: 0.3rem; font-weight: 650; text-decoration: none; }
.k-announce-link .k-icon { width: 1rem; height: 1rem; }

.k-b-section-nav { padding-block: 0.75rem; }
.k-section-nav-inner { display: flex; flex-wrap: wrap; align-items: center; gap: 0.5rem 1rem; padding-bottom: 0.75rem; border-bottom: 1px solid var(--k-border); }
.k-section-nav-title { color: var(--k-muted); font-size: 0.85rem; font-weight: 650; text-transform: uppercase; letter-spacing: 0.07em; }
.k-section-nav-inner ul { display: flex; flex-wrap: wrap; gap: 0.4rem; list-style: none; }
.k-section-nav-link { display: inline-block; padding: 0.3rem 0.8rem; border-radius: 999px; border: 1px solid var(--k-border-strong); color: var(--k-text); text-decoration: none; font-size: 0.9rem; }
.k-section-nav-link:hover { border-color: var(--k-accent); color: var(--k-accent); }
.k-b-section-nav--list .k-section-nav-link { border: 0; padding: 0.2rem 0; text-decoration: underline; color: var(--k-accent); }

.k-features { display: grid; grid-template-columns: repeat(auto-fit, minmax(15.5rem, 1fr)); gap: clamp(1.75rem, 3vw, 2.5rem) clamp(1.5rem, 3vw, 3rem); list-style: none; }
.k-feature h3 { margin-top: 1rem; }
.k-feature p { color: var(--k-muted); margin-top: 0.5rem; }
.k-feature-icon { display: inline-grid; place-items: center; width: 2.75rem; height: 2.75rem; border-radius: var(--k-radius); background: var(--k-accent-soft); color: var(--k-accent); }
.k-b-features--list .k-features { grid-template-columns: 1fr; gap: 0; max-width: 48rem; }
.k-b-features--list .k-feature { display: grid; grid-template-columns: auto 1fr; column-gap: 1.25rem; padding-block: 1.35rem; border-top: 1px solid var(--k-border); }
.k-b-features--list .k-feature-icon { grid-row: span 2; }
.k-b-features--list .k-feature h3 { margin-top: 0.2rem; }
.k-b-features--columns .k-features { grid-template-columns: repeat(auto-fit, minmax(20rem, 1fr)); }
.k-b-features--columns .k-feature { padding-top: 1.5rem; border-top: 2px solid var(--k-text); }
.k-b-features--columns .k-feature-icon { background: transparent; width: auto; height: auto; justify-content: start; }

.k-text-split { display: grid; grid-template-columns: minmax(0, 0.8fr) minmax(0, 1.2fr); gap: clamp(1.5rem, 5vw, 5rem); }
.k-text-split .k-head { margin-bottom: 0; }
@media (max-width: 48rem) { .k-text-split { grid-template-columns: 1fr; } }

.k-steps { display: grid; grid-template-columns: repeat(auto-fit, minmax(14rem, 1fr)); gap: 1.5rem; list-style: none; }
.k-step-item { display: grid; grid-template-columns: auto 1fr; gap: 1rem; padding: 1.5rem; border-radius: var(--k-radius-lg); background: var(--k-surface); border: 1px solid var(--k-border); }
.k-step-item p { color: var(--k-muted); margin-top: 0.4rem; }
.k-step-number { display: inline-grid; place-items: center; width: 2.25rem; height: 2.25rem; border-radius: 50%; background: var(--k-accent); color: var(--k-accent-fg); font-weight: 700; font-size: 0.95rem; font-variant-numeric: tabular-nums; }
.k-b-steps--timeline .k-steps { grid-template-columns: 1fr; gap: 0; max-width: 44rem; }
.k-b-steps--timeline .k-step-item { background: transparent; border: 0; border-left: 2px solid var(--k-border-strong); border-radius: 0; padding: 0 0 2rem 1.75rem; margin-left: 1.1rem; position: relative; }
.k-b-steps--timeline .k-step-number { position: absolute; left: -1.2rem; top: -0.1rem; }

.k-faq-layout { display: grid; grid-template-columns: minmax(0, 0.75fr) minmax(0, 1.25fr); gap: clamp(1.5rem, 5vw, 5rem); align-items: start; }
@media (max-width: 52rem) { .k-faq-layout { grid-template-columns: 1fr; } }
.k-faq { border-top: 1px solid var(--k-border); }
.k-faq-item { border-bottom: 1px solid var(--k-border); }
.k-faq-item summary { display: flex; align-items: center; justify-content: space-between; gap: 1rem; padding: 1.15rem 0; cursor: pointer; list-style: none; font-weight: 650; font-size: 1.05rem; }
.k-faq-item summary::-webkit-details-marker { display: none; }
.k-faq-item summary .k-icon { color: var(--k-muted); transition: transform 160ms ease; }
.k-faq-item[open] summary .k-icon { transform: rotate(45deg); color: var(--k-accent); }
.k-faq-answer { color: var(--k-muted); padding-bottom: 1.25rem; }
.k-faq-list { display: grid; gap: 1.5rem; margin: 0; }
.k-faq-row dd { margin: 0.5rem 0 0; color: var(--k-muted); }

.k-cta { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 1.5rem 3rem; padding: clamp(1.75rem, 4.5vw, 3.25rem); border-radius: var(--k-radius-lg); background: var(--k-accent-soft); }
.k-cta .k-actions { margin-top: 0; }
.k-cta-copy { max-width: 40rem; }
.k-b-cta-band--card .k-cta { background: var(--k-surface); border: 1px solid var(--k-border); box-shadow: var(--k-shadow); }
.k-b-cta-band--split .k-cta { background: transparent; padding-inline: 0; border-block: 1px solid var(--k-border); border-radius: 0; }

.k-split-grid { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: clamp(2rem, 6vw, 5rem); align-items: center; }
.k-b-split--left .k-split-art { order: -1; }
@media (max-width: 52rem) { .k-split-grid { grid-template-columns: 1fr; } .k-b-split--left .k-split-art { order: 0; } }
.k-b-split .k-head { margin-bottom: 1rem; }
.k-points { display: grid; gap: 0.6rem; list-style: none; margin-top: 1.25rem; }
.k-points li { display: flex; gap: 0.6rem; align-items: flex-start; }
.k-points .k-icon { color: var(--k-accent); margin-top: 0.2rem; width: 1.1rem; height: 1.1rem; }

.k-projects { display: grid; grid-template-columns: repeat(auto-fill, minmax(18rem, 1fr)); gap: 1.25rem; list-style: none; }
.k-project article { height: 100%; padding: 1.5rem; border-radius: var(--k-radius-lg); border: 1px solid var(--k-border); background: var(--k-surface); transition: border-color 140ms ease; }
.k-project article:hover { border-color: var(--k-border-strong); }
.k-project h3 { margin-top: 0.35rem; }
.k-project article > p:not(.k-meta) { color: var(--k-muted); margin-top: 0.6rem; }
.k-card-link { color: var(--k-text); text-decoration: none; }
.k-card-link:hover { color: var(--k-accent); text-decoration: underline; }
.k-b-projects--list .k-projects { grid-template-columns: 1fr; gap: 0; }
.k-b-projects--list .k-project article { border: 0; border-top: 1px solid var(--k-border); border-radius: 0; background: transparent; padding-inline: 0; }

.k-team { display: grid; grid-template-columns: repeat(auto-fill, minmax(15rem, 1fr)); gap: 1.75rem; list-style: none; }
.k-person { display: flex; gap: 1rem; align-items: flex-start; }
.k-person p:not(.k-meta) { color: var(--k-muted); font-size: 0.95rem; margin-top: 0.5rem; }
.k-avatar { display: inline-grid; place-items: center; width: 3.25rem; height: 3.25rem; border-radius: 50%; background: var(--k-accent-soft); color: var(--k-accent); font-weight: 700; flex: none; letter-spacing: 0.02em; }
.k-avatar--small { width: 2.4rem; height: 2.4rem; font-size: 0.85rem; }
.k-b-team--list .k-team { grid-template-columns: 1fr; max-width: 44rem; }

.k-contact { display: grid; grid-template-columns: minmax(0, 0.9fr) minmax(0, 1.1fr); gap: clamp(1.5rem, 5vw, 4rem); align-items: start; }
@media (max-width: 52rem) { .k-contact { grid-template-columns: 1fr; } }
.k-contact-body { display: grid; gap: 1.5rem; padding: 1.75rem; border-radius: var(--k-radius-lg); background: var(--k-surface); border: 1px solid var(--k-border); }
.k-details { display: grid; gap: 1.1rem; margin: 0; }
.k-detail dt { display: flex; align-items: center; gap: 0.5rem; color: var(--k-muted); font-size: 0.85rem; font-weight: 650; text-transform: uppercase; letter-spacing: 0.06em; }
.k-detail dt .k-icon { color: var(--k-accent); width: 1rem; height: 1rem; }
.k-detail dd { margin: 0.25rem 0 0; font-size: 1.05rem; }
.k-hours { border-collapse: collapse; width: 100%; font-size: 0.95rem; }
.k-hours caption { text-align: left; color: var(--k-muted); font-size: 0.85rem; font-weight: 650; text-transform: uppercase; letter-spacing: 0.06em; padding-bottom: 0.4rem; }
.k-hours th, .k-hours td { text-align: left; padding: 0.4rem 0; border-top: 1px solid var(--k-border); font-weight: 500; }
.k-hours td { text-align: right; color: var(--k-muted); }

.k-timeline { display: grid; list-style: none; max-width: 50rem; }
.k-timeline-item { display: grid; grid-template-columns: 9.5rem 1fr; gap: 1.5rem; padding-block: 1.35rem; border-top: 1px solid var(--k-border); }
.k-timeline-period { color: var(--k-muted); font-variant-numeric: tabular-nums; font-size: 0.95rem; padding-top: 0.1rem; }
.k-timeline-item p:not(.k-meta):not(.k-timeline-period) { color: var(--k-muted); margin-top: 0.4rem; }
@media (max-width: 36rem) { .k-timeline-item { grid-template-columns: 1fr; gap: 0.35rem; } }
.k-b-timeline--compact .k-timeline-item { padding-block: 0.85rem; }

.k-articles { display: grid; list-style: none; max-width: 50rem; }
.k-article article { padding-block: 1.4rem; border-top: 1px solid var(--k-border); }
.k-article h3 { margin-top: 0.3rem; font-size: 1.25rem; }
.k-article article > p:not(.k-meta) { color: var(--k-muted); margin-top: 0.5rem; }
.k-b-articles--cards .k-articles { grid-template-columns: repeat(auto-fill, minmax(17rem, 1fr)); gap: 1.25rem; max-width: none; }
.k-b-articles--cards .k-article article { border: 1px solid var(--k-border); border-radius: var(--k-radius-lg); padding: 1.5rem; background: var(--k-surface); height: 100%; }

.k-quotes { display: grid; grid-template-columns: repeat(auto-fit, minmax(17rem, 1fr)); gap: 1.25rem; list-style: none; }
.k-quote { margin: 0; height: 100%; display: flex; flex-direction: column; justify-content: space-between; gap: 1.5rem; padding: 1.75rem; border-radius: var(--k-radius-lg); background: var(--k-surface); border: 1px solid var(--k-border); }
.k-quote blockquote { margin: 0; font-size: 1.075rem; line-height: 1.55; }
.k-quote blockquote p::before { content: "\\201C"; color: var(--k-accent); font-family: var(--k-font-heading); font-size: 2.4rem; line-height: 0; vertical-align: -0.6rem; margin-right: 0.15rem; }
.k-quote figcaption { display: flex; align-items: center; gap: 0.75rem; }
.k-quote figcaption > span:last-child { display: grid; }
.k-b-testimonials--single .k-quotes { grid-template-columns: 1fr; max-width: 50rem; margin-inline: auto; }
.k-b-testimonials--single .k-quote { background: transparent; border: 0; text-align: center; align-items: center; }
.k-b-testimonials--single .k-quote blockquote { font-family: var(--k-font-heading); font-size: clamp(1.35rem, 2.6vw, 1.9rem); letter-spacing: var(--k-tracking); }
.k-b-testimonials--wall .k-quotes { display: block; columns: 18rem 3; column-gap: 1.25rem; }
.k-b-testimonials--wall .k-quotes > li { break-inside: avoid; margin-bottom: 1.25rem; }

.k-logos { display: flex; flex-wrap: wrap; justify-content: center; gap: 1rem clamp(1.75rem, 4vw, 3.25rem); list-style: none; }
.k-logos li { color: var(--k-muted); font-family: var(--k-font-heading); font-weight: 700; font-size: 1.15rem; letter-spacing: 0.02em; }
.k-b-logos--grid .k-logos { display: grid; grid-template-columns: repeat(auto-fill, minmax(10rem, 1fr)); }
.k-b-logos--grid .k-logos li { padding: 1.1rem; text-align: center; border: 1px solid var(--k-border); border-radius: var(--k-radius); }

.k-stats { display: grid; grid-template-columns: repeat(auto-fit, minmax(12rem, 1fr)); gap: 1.5rem; margin: 0; }
.k-stat { padding-top: 1.1rem; border-top: 2px solid var(--k-accent); }
.k-stat dt { color: var(--k-muted); font-size: 0.95rem; order: 2; }
.k-stat dd { margin: 0; display: grid; gap: 0.25rem; }
.k-stat-value { font-family: var(--k-font-heading); font-weight: var(--k-heading-weight); font-size: clamp(2rem, 4vw, 2.85rem); letter-spacing: var(--k-tracking); line-height: 1.05; font-variant-numeric: tabular-nums; }
.k-b-stats--cards .k-stat { border: 1px solid var(--k-border); border-radius: var(--k-radius-lg); padding: 1.5rem; background: var(--k-surface); }

.k-tiers { display: grid; grid-template-columns: repeat(auto-fit, minmax(15rem, 1fr)); gap: 1.25rem; list-style: none; align-items: stretch; }
.k-tier { display: flex; flex-direction: column; gap: 0.75rem; padding: 1.75rem; border-radius: var(--k-radius-lg); background: var(--k-surface); border: 1px solid var(--k-border); }
.k-tier .k-btn { margin-top: auto; }
.k-tier .k-points { margin-block: 0.5rem 1rem; }
.k-tier--highlight { border: 2px solid var(--k-accent); box-shadow: var(--k-shadow); }
.k-price { display: flex; align-items: baseline; gap: 0.4rem; }
.k-price-value { font-family: var(--k-font-heading); font-weight: var(--k-heading-weight); font-size: 2rem; letter-spacing: var(--k-tracking); font-variant-numeric: tabular-nums; }
.k-price-period { color: var(--k-muted); font-size: 0.95rem; }
.k-b-pricing--stacked .k-tiers { grid-template-columns: 1fr; max-width: 46rem; }
.k-price-list { display: grid; list-style: none; max-width: 48rem; }
.k-b-price-list--columns .k-price-list { grid-template-columns: repeat(auto-fit, minmax(20rem, 1fr)); column-gap: 3rem; max-width: none; }
.k-price-row { padding-block: 1rem; border-bottom: 1px solid var(--k-border); }
.k-price-row-main { display: flex; align-items: baseline; gap: 0.75rem; }
.k-price-row .k-price-value { font-size: 1.15rem; white-space: nowrap; }
.k-price-row .k-meta { margin-top: 0.3rem; }
.k-leader { flex: 1; border-bottom: 1px dotted var(--k-border-strong); transform: translateY(-0.3rem); min-width: 1.5rem; }

.k-form-layout { display: grid; gap: clamp(1.5rem, 5vw, 4rem); align-items: start; }
.k-form-layout--split { grid-template-columns: minmax(0, 0.85fr) minmax(0, 1.15fr); }
@media (max-width: 52rem) { .k-form-layout--split { grid-template-columns: 1fr; } }
.k-form-layout--stacked { max-width: 44rem; }
.k-form-layout--stacked .k-head { margin-bottom: 0; }
.k-form-panel { padding: clamp(1.25rem, 3.5vw, 2rem); border-radius: var(--k-radius-lg); background: var(--k-surface); border: 1px solid var(--k-border); box-shadow: var(--k-shadow); }
.k-form { display: grid; gap: 1.15rem; }
.k-field { display: grid; gap: 0.4rem; }
.k-field label { font-weight: 600; font-size: 0.95rem; }
.k-field--check { grid-template-columns: auto 1fr; align-items: center; column-gap: 0.65rem; }
.k-field--check .k-help, .k-field--check .k-field-error { grid-column: 2; }
.k-req { color: var(--k-danger); margin-left: 0.2rem; }
.k-help { color: var(--k-muted); font-size: 0.875rem; }
.k-input { width: 100%; min-height: 2.85rem; padding: 0.65rem 0.85rem; border: 1px solid var(--k-border-strong); border-radius: var(--k-radius); background: var(--k-bg); color: var(--k-text); font-size: 1rem; transition: border-color 120ms ease, box-shadow 120ms ease; }
.k-input:hover { border-color: var(--k-muted); }
.k-input:focus { outline: none; border-color: var(--k-accent); box-shadow: 0 0 0 3px color-mix(in srgb, var(--k-accent) 28%, transparent); }
textarea.k-input { resize: vertical; min-height: 6rem; line-height: 1.5; }
.k-input[aria-invalid="true"] { border-color: var(--k-danger); }
.k-check { width: 1.2rem; height: 1.2rem; accent-color: var(--k-accent); margin: 0; }
.k-field-error { color: var(--k-danger); font-size: 0.875rem; font-weight: 550; }
.k-form-foot { display: flex; flex-wrap: wrap; align-items: center; gap: 0.75rem 1rem; margin-top: 0.35rem; }
.k-form-status { font-size: 0.95rem; font-weight: 550; }
.k-form-status:empty { display: none; }
.k-form-status[data-tone="ok"] { color: var(--k-success); }
.k-form-status[data-tone="note"] { color: var(--k-note); background: var(--k-note-bg); padding: 0.6rem 0.85rem; border-radius: var(--k-radius); }
.k-form-status[data-tone="error"] { color: var(--k-danger); }
.k-form-alt { display: flex; gap: 0.5rem; align-items: center; color: var(--k-muted); font-size: 0.925rem; padding-top: 0.85rem; border-top: 1px solid var(--k-border); }
.k-form-alt .k-icon { width: 1rem; height: 1rem; }
.k-form-note { display: flex; gap: 0.75rem; margin-top: 1.5rem; padding: 1rem 1.15rem; border-radius: var(--k-radius); background: var(--k-surface-2); color: var(--k-muted); }
.k-form-note .k-icon { color: var(--k-accent); margin-top: 0.15rem; }
.k-fieldset { border: 0; margin: 0; padding: 0; display: grid; gap: 1.15rem; }
.k-fieldset legend { display: flex; gap: 0.6rem; align-items: baseline; padding: 0 0 0.25rem; font-family: var(--k-font-heading); font-weight: var(--k-heading-weight); font-size: 1.15rem; }
.k-step-count { color: var(--k-muted); font-family: var(--k-font-body); font-size: 0.85rem; font-variant-numeric: tabular-nums; }
.k-review { display: grid; gap: 0.6rem; margin: 0; padding: 1rem; border-radius: var(--k-radius); background: var(--k-surface-2); }
.k-review dt { color: var(--k-muted); font-size: 0.85rem; }
.k-review dd { margin: 0 0 0.4rem; }
.k-signup { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 1.5rem 3rem; padding: clamp(1.5rem, 4vw, 2.75rem); border-radius: var(--k-radius-lg); background: var(--k-accent-soft); }
.k-signup-copy { max-width: 32rem; }
.k-signup .k-form { grid-template-columns: minmax(14rem, 1fr) auto; align-items: end; gap: 0.75rem; }
.k-signup .k-form-foot { margin: 0; }
.k-signup .k-form-status, .k-signup .k-form-alt { grid-column: 1 / -1; }
.k-b-signup--card .k-signup { background: var(--k-surface); border: 1px solid var(--k-border); }
@media (max-width: 36rem) { .k-signup .k-form { grid-template-columns: 1fr; } }

.k-chart { margin: 0; padding: clamp(1rem, 3vw, 1.75rem); border-radius: var(--k-radius-lg); background: var(--k-surface); border: 1px solid var(--k-border); }
.k-chart-svg { width: 100%; height: auto; overflow: visible; }
.k-chart-svg text { fill: var(--k-muted); font-family: var(--k-font-body); font-size: 12px; }
.k-chart-tick line { stroke: var(--k-border); stroke-width: 1; }
.k-chart-axis { stroke: var(--k-border-strong); stroke-width: 1.25; }
.k-chart-bar { fill: var(--k-accent); }
.k-chart-bar:hover { fill-opacity: 0.82; }
.k-chart-line { fill: none; stroke: var(--k-accent); stroke-width: 2.5; stroke-linejoin: round; stroke-linecap: round; }
.k-chart-area { fill: var(--k-accent); fill-opacity: 0.1; }
.k-chart-dot { fill: var(--k-surface); stroke: var(--k-accent); stroke-width: 2; }
.k-chart-svg .k-chart-value { fill: var(--k-text); font-weight: 600; }
.k-chart figcaption { display: grid; gap: 0.25rem; margin-top: 1rem; }
.k-chart-data { margin-top: 1rem; }
.k-chart-data summary { cursor: pointer; color: var(--k-accent); font-weight: 600; font-size: 0.925rem; }
.k-chart-data .k-table { margin-top: 0.75rem; }

.k-table-scroll { position: relative; overflow-x: auto; border: 1px solid var(--k-border); border-radius: var(--k-radius-lg); background: var(--k-surface); }
.k-table { width: 100%; border-collapse: collapse; font-size: 0.95rem; }
.k-table th, .k-table td { padding: 0.7rem 0.9rem; text-align: left; vertical-align: top; overflow-wrap: normal; }
.k-table td { overflow-wrap: anywhere; min-width: 6rem; }
.k-table thead th { color: var(--k-muted); font-size: 0.8rem; font-weight: 650; letter-spacing: 0.05em; text-transform: uppercase; border-bottom: 1px solid var(--k-border); white-space: nowrap; }
.k-table tbody tr + tr td, .k-table tbody tr + tr th { border-top: 1px solid var(--k-border); }
.k-table--striped tbody tr:nth-child(even) { background: color-mix(in srgb, var(--k-surface-2) 55%, transparent); }
.k-table--compact th, .k-table--compact td { padding: 0.45rem 0.65rem; }
.k-num { text-align: right !important; font-variant-numeric: tabular-nums; white-space: nowrap; }
.k-sort { all: unset; cursor: pointer; display: inline-flex; gap: 0.3rem; align-items: center; }
.k-sort:focus-visible { outline: 3px solid var(--k-accent); outline-offset: 2px; }
th[aria-sort="ascending"] .k-sort::after { content: "\\2191"; }
th[aria-sort="descending"] .k-sort::after { content: "\\2193"; }
.k-table-tools { margin-bottom: 0.85rem; max-width: 22rem; }
.k-table-note { margin-top: 0.6rem; }
.k-kpis { display: grid; grid-template-columns: repeat(auto-fit, minmax(11rem, 1fr)); gap: 1rem; margin: 0 0 0.75rem; }
.k-kpi { padding: 1.25rem; border-radius: var(--k-radius-lg); background: var(--k-surface); border: 1px solid var(--k-border); }
.k-kpi dt { color: var(--k-muted); font-size: 0.9rem; }
.k-kpi dd { margin: 0.35rem 0 0; font-family: var(--k-font-heading); font-weight: var(--k-heading-weight); font-size: clamp(1.6rem, 3vw, 2.2rem); letter-spacing: var(--k-tracking); font-variant-numeric: tabular-nums; }
.k-b-kpis--row .k-kpi, .k-b-summary--row .k-kpi { background: transparent; border: 0; border-left: 3px solid var(--k-accent); border-radius: 0; padding: 0.25rem 0 0.25rem 1rem; }
.k-kpis + .k-meta { margin-top: 0.25rem; }

.k-app { display: grid; gap: 1rem; }
.k-app-bar { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 0.75rem; }
.k-app-search { position: relative; flex: 1 1 16rem; max-width: 24rem; }
.k-app-search .k-icon { position: absolute; left: 0.8rem; top: 50%; transform: translateY(-50%); color: var(--k-muted); width: 1.05rem; height: 1.05rem; pointer-events: none; }
.k-input--search { padding-left: 2.4rem; }
.k-app-filter { flex: 0 1 14rem; }
.k-app-form { padding: 1.25rem; border-radius: var(--k-radius-lg); border: 1px solid var(--k-border-strong); background: var(--k-surface); display: grid; gap: 1rem; }
.k-app-form-fields { display: grid; grid-template-columns: repeat(auto-fill, minmax(13rem, 1fr)); gap: 1rem; }
.k-app--entry .k-app-form { border: 0; padding: 0; background: transparent; }
.k-app--entry .k-app-form-fields { grid-template-columns: 1fr; }
.k-row-cell { white-space: nowrap; text-align: right; width: 1%; }
.k-row-actions { display: inline-flex; flex-wrap: wrap; gap: 0.35rem; }
.k-row-actions .k-btn--small { min-height: 2rem; padding: 0.3rem 0.7rem; font-size: 0.85rem; }
.k-cards { display: grid; grid-template-columns: repeat(auto-fill, minmax(16rem, 1fr)); gap: 1rem; list-style: none; }
.k-record-card { position: relative; padding: 1.25rem; border-radius: var(--k-radius-lg); background: var(--k-surface); border: 1px solid var(--k-border); }
.k-record-card dl, .k-dir-card dl { display: grid; gap: 0.35rem; margin: 0.75rem 0 0; font-size: 0.925rem; }
.k-record-card dl div, .k-dir-card dl div { display: flex; justify-content: space-between; gap: 1rem; }
.k-record-card dt, .k-dir-card dt { color: var(--k-muted); }
.k-record-card dd, .k-dir-card dd { margin: 0; text-align: right; }
.k-record-card .k-row-actions { margin-top: 0.9rem; }
.k-board { position: relative; display: grid; grid-auto-flow: column; grid-auto-columns: minmax(15rem, 1fr); gap: 1rem; overflow-x: auto; padding-bottom: 0.5rem; }
.k-board-col { padding: 0.85rem; border-radius: var(--k-radius-lg); background: var(--k-surface-2); min-height: 8rem; }
.k-board-head { display: flex; justify-content: space-between; align-items: center; font-size: 0.95rem; margin-bottom: 0.75rem; padding-inline: 0.25rem; }
.k-count { color: var(--k-muted); font-size: 0.85rem; font-variant-numeric: tabular-nums; font-family: var(--k-font-body); }
.k-board-col ul { display: grid; gap: 0.6rem; list-style: none; }
.k-board-card { padding: 0.85rem 0.95rem; border-radius: var(--k-radius); background: var(--k-surface); border: 1px solid var(--k-border); box-shadow: 0 1px 0 rgb(0 0 0 / 0.03); }
.k-board-title { font-weight: 600; }
.k-board-card .k-meta { font-size: 0.85rem; margin-top: 0.2rem; }
.k-board-move { margin-top: 0.6rem; min-height: 2.1rem; padding: 0.3rem 0.5rem; font-size: 0.85rem; }
.k-board-card .k-row-actions { margin-top: 0.5rem; }
.k-agenda { display: grid; list-style: none; border-top: 1px solid var(--k-border); }
.k-agenda-item { display: grid; grid-template-columns: 8.5rem 1fr auto; gap: 1rem; align-items: center; padding: 0.8rem 0; border-bottom: 1px solid var(--k-border); }
.k-agenda-date { color: var(--k-muted); font-variant-numeric: tabular-nums; font-size: 0.95rem; }
.k-month-nav { display: flex; align-items: center; gap: 0.5rem; }
.k-month-title { font-family: var(--k-font-heading); font-weight: var(--k-heading-weight); font-size: 1.15rem; min-width: 10rem; text-align: center; }
.k-month { display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); border: 1px solid var(--k-border); border-radius: var(--k-radius-lg); overflow: hidden; background: var(--k-border); gap: 1px; }
.k-month-dow { background: var(--k-surface-2); color: var(--k-muted); font-size: 0.75rem; font-weight: 650; text-transform: uppercase; letter-spacing: 0.05em; padding: 0.45rem; text-align: center; }
.k-day { background: var(--k-surface); min-height: 5.75rem; padding: 0.4rem; display: grid; align-content: start; gap: 0.25rem; }
.k-day--out { background: var(--k-bg); }
.k-day--out .k-day-number { opacity: 0.6; }
.k-day--today .k-day-number { background: var(--k-accent); color: var(--k-accent-fg); }
.k-day-number { justify-self: start; display: inline-grid; place-items: center; min-width: 1.6rem; height: 1.6rem; border-radius: 999px; font-size: 0.8rem; font-variant-numeric: tabular-nums; color: var(--k-muted); }
.k-day-entry { font-size: 0.78rem; line-height: 1.25; padding: 0.2rem 0.35rem; border-radius: 4px; background: var(--k-accent-soft); color: var(--k-text); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
@media (max-width: 40rem) { .k-day { min-height: 3.5rem; } .k-day-entry { font-size: 0.7rem; } }
.k-progress-row { display: grid; gap: 0.5rem; max-width: 30rem; }
.k-progress-text { color: var(--k-muted); }
.k-progress-text strong { color: var(--k-text); font-size: 1.15rem; }
.k-progress { -webkit-appearance: none; appearance: none; width: 100%; height: 0.55rem; border: 0; border-radius: 999px; background: var(--k-surface-2); overflow: hidden; }
.k-progress::-webkit-progress-bar { background: var(--k-surface-2); border-radius: 999px; }
.k-progress::-webkit-progress-value { background: var(--k-accent); border-radius: 999px; }
.k-progress::-moz-progress-bar { background: var(--k-accent); border-radius: 999px; }
.k-checklist { display: grid; list-style: none; border: 1px solid var(--k-border); border-radius: var(--k-radius-lg); background: var(--k-surface); }
.k-check-item { display: flex; align-items: center; gap: 0.85rem; padding: 0.85rem 1.1rem; }
.k-check-item + .k-check-item { border-top: 1px solid var(--k-border); }
.k-check-item label { flex: 1; cursor: pointer; }
.k-check-item .k-check:checked + label { color: var(--k-muted); text-decoration: line-through; text-decoration-color: var(--k-border-strong); }
.k-b-checklist--compact .k-check-item { padding-block: 0.5rem; }
.k-dir { display: grid; grid-template-columns: repeat(auto-fill, minmax(16.5rem, 1fr)); gap: 1rem; list-style: none; }
.k-dir-card article { height: 100%; padding: 1.35rem; border-radius: var(--k-radius-lg); background: var(--k-surface); border: 1px solid var(--k-border); }
.k-dir-card h3 { margin-top: 0.6rem; }
.k-b-directory-list--list .k-dir { grid-template-columns: 1fr; }

.k-docs { display: grid; grid-template-columns: 15rem minmax(0, 1fr); gap: clamp(1.5rem, 4vw, 3.5rem); align-items: start; }
.k-docs-side { position: sticky; top: 5rem; padding-top: calc(var(--k-section) * 0.6); max-height: calc(100vh - 5rem); overflow-y: auto; }
.k-docs-nav ul { list-style: none; display: grid; gap: 0.15rem; }
.k-docs-nav ul ul { margin: 0.2rem 0 0.5rem 0.75rem; padding-left: 0.75rem; border-left: 1px solid var(--k-border); }
.k-docs-link { display: block; padding: 0.35rem 0.6rem; border-radius: var(--k-radius); color: var(--k-muted); text-decoration: none; font-weight: 550; font-size: 0.95rem; }
.k-docs-link:hover { color: var(--k-text); background: var(--k-surface-2); }
.k-docs-link[aria-current="page"] { color: var(--k-accent); background: var(--k-accent-soft); }
.k-docs-sub { display: block; padding: 0.2rem 0.4rem; color: var(--k-muted); text-decoration: none; font-size: 0.875rem; }
.k-docs-sub:hover { color: var(--k-text); }
.k-docs-main .k-wrap, .k-docs-main .k-sample { padding-inline: 0; }
.k-docs-main .k-block { padding-block: 1.25rem; }
@media (max-width: 52rem) { .k-docs { grid-template-columns: 1fr; } .k-docs-side { position: static; max-height: none; padding-top: 1.25rem; border-bottom: 1px solid var(--k-border); padding-bottom: 1rem; } .k-docs-nav ul ul { display: none; } .k-docs-nav > ul { display: flex; flex-wrap: wrap; gap: 0.35rem; } }
.k-doc .k-h2 { font-size: clamp(1.4rem, 2.4vw, 1.8rem); margin-bottom: 0.85rem; }
.k-b-doc-section--numbered { counter-increment: kit-doc; }
.k-b-doc-section--numbered .k-h2::before { content: counter(kit-doc) ". "; color: var(--k-accent); }
.k-body--docs .k-main { counter-reset: kit-doc; }
.k-doc-points { margin-top: 1rem; padding-left: 1.25rem; display: grid; gap: 0.4rem; max-width: 42rem; }
.k-code { margin-top: 0.75rem; border-radius: var(--k-radius-lg); overflow: hidden; background: #15171c; color: #e6e6e3; border: 1px solid #2a2d34; }
.k-code-bar { display: flex; justify-content: space-between; align-items: center; padding: 0.45rem 0.6rem 0.45rem 1rem; border-bottom: 1px solid #2a2d34; }
.k-code-lang { font-size: 0.78rem; font-weight: 650; letter-spacing: 0.06em; text-transform: uppercase; color: #a8acb3; }
.k-code-copy { border: 1px solid #3a3e47; background: transparent; color: #e6e6e3; border-radius: 6px; padding: 0.25rem 0.65rem; font-size: 0.8rem; cursor: pointer; }
.k-code-copy:hover { background: #22252c; }
.k-code-copy:focus-visible { outline-color: #8ab4ff; }
.k-pre { margin: 0; padding: 1rem 1.15rem; overflow-x: auto; font-size: 0.875rem; line-height: 1.6; white-space: pre; tab-size: 2; }
.k-pre:focus-visible { outline: 3px solid #8ab4ff; outline-offset: -3px; }
.k-b-code-sample .k-h3 { margin-bottom: 0.25rem; }
.k-b-code-sample .k-meta { margin-top: 0.6rem; }
.k-endpoint { padding: clamp(1.15rem, 3vw, 1.75rem); border-radius: var(--k-radius-lg); background: var(--k-surface); border: 1px solid var(--k-border); display: grid; gap: 1rem; }
.k-endpoint-head { display: flex; flex-wrap: wrap; align-items: center; gap: 0.75rem; font-size: 1.15rem; }
.k-endpoint-path { font-size: 1rem; font-weight: 600; letter-spacing: 0; overflow-wrap: anywhere; }
.k-method { display: inline-block; padding: 0.2rem 0.55rem; border-radius: 6px; font-family: var(--k-font-code); font-size: 0.78rem; font-weight: 700; letter-spacing: 0.04em; border: 1.5px solid currentColor; }
.k-method--get { color: var(--k-success); }
.k-method--post { color: var(--k-accent); }
.k-method--put, .k-method--patch { color: var(--k-note); background: var(--k-note-bg); }
.k-method--delete { color: var(--k-danger); }
.k-endpoint-label { color: var(--k-muted); font-size: 0.85rem; font-weight: 650; text-transform: uppercase; letter-spacing: 0.06em; }
.k-params code { font-size: 0.875rem; }
.k-param-req { display: block; color: var(--k-danger); font-size: 0.75rem; font-weight: 600; margin-top: 0.15rem; }
.k-b-endpoint--compact .k-endpoint { background: transparent; border: 0; border-top: 1px solid var(--k-border); border-radius: 0; padding-inline: 0; }
.k-callout { display: flex; gap: 0.85rem; padding: 1rem 1.15rem; border-radius: var(--k-radius); background: var(--k-accent-soft); border-left: 3px solid var(--k-accent); }
.k-callout-icon { color: var(--k-accent); padding-top: 0.15rem; }
.k-callout-title { font-weight: 700; margin-bottom: 0.25rem; }
.k-b-callout--tip .k-callout { background: var(--k-surface-2); border-left-color: var(--k-success); }
.k-b-callout--tip .k-callout-icon { color: var(--k-success); }
.k-b-callout--warning .k-callout { background: var(--k-note-bg); border-left-color: var(--k-note); color: var(--k-note); }
.k-b-callout--warning .k-callout-icon { color: var(--k-note); }

.k-ai-panel { padding: clamp(1.25rem, 3.5vw, 2rem); border-radius: var(--k-radius-lg); background: var(--k-surface); border: 1px solid var(--k-border); max-width: 52rem; }
.k-ai-panel .k-head { margin-bottom: 1.25rem; }
.k-ai-badge { display: inline-flex; align-items: center; gap: 0.4rem; margin-bottom: 1rem; padding: 0.25rem 0.65rem; border-radius: 999px; background: var(--k-accent-soft); color: var(--k-accent); font-size: 0.8rem; font-weight: 650; }
.k-ai-badge .k-icon { width: 0.95rem; height: 0.95rem; }
.k-ai { display: grid; gap: 0.6rem; }
.k-ai-label { font-weight: 600; font-size: 0.95rem; }
.k-ai-state { color: var(--k-muted); font-size: 0.925rem; }
.k-ai-out { padding: 1.1rem 1.25rem; border-radius: var(--k-radius); background: var(--k-surface-2); white-space: pre-wrap; line-height: 1.6; }
.k-ai-out[data-tone="error"] { background: var(--k-note-bg); color: var(--k-note); }
.k-ai-cite { margin-top: 0.85rem; padding-top: 0.75rem; border-top: 1px solid var(--k-border); display: grid; gap: 0.4rem; font-size: 0.9rem; white-space: normal; }
.k-ai-cite li { list-style: none; color: var(--k-muted); }
.k-ai-cite a { font-weight: 600; }
.k-ai-meta { margin-top: 0.75rem; color: var(--k-muted); font-size: 0.8rem; white-space: normal; }
.k-ai-greeting { display: flex; gap: 0.6rem; align-items: flex-start; margin-bottom: 1rem; padding: 0.85rem 1rem; border-radius: var(--k-radius); background: var(--k-surface-2); }
.k-ai-greeting .k-icon { color: var(--k-accent); margin-top: 0.15rem; }
.k-ai-panel--assistant { border-top: 3px solid var(--k-accent); }

.k-select-mode [data-block-id] { cursor: pointer; }
.k-select-mode [data-block-id]:hover { outline: 2px dashed var(--k-accent); outline-offset: -2px; }
.k-select-mode a, .k-select-mode button, .k-select-mode input, .k-select-mode select, .k-select-mode textarea, .k-select-mode summary { pointer-events: none; }
.k-highlight { outline: 3px solid var(--k-accent) !important; outline-offset: -3px; }

@media (prefers-reduced-motion: reduce) { html { scroll-behavior: auto; } *, *::before, *::after { transition: none !important; animation: none !important; } }
@media print { .k-header, .k-nav-toggle, .k-skip, .k-form, .k-app-bar, .k-row-actions { display: none !important; } .k-block { padding-block: 1rem; } }
`;

export function kitStylesheet(design: DesignSpec): string {
  return `${themeVariables(design)}${COMPONENT_CSS.trimStart()}`;
}
