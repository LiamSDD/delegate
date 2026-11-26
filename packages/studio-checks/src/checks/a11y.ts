import { type CheckResult } from "@delegate/studio";

import { type CheckContext, type PageView } from "../checker/context";
import { emit, plural, quote, type Finding } from "../checker/results";
import { type HtmlElement } from "../html/document";

const UNLABELLED_INPUT_TYPES: ReadonlySet<string> = new Set([
  "hidden",
  "submit",
  "reset",
  "button",
  "image",
]);

function accessibleName(page: PageView, element: HtmlElement, labels: Map<string, string>): string {
  const { doc } = page;
  const aria = doc.attr(element, "aria-label")?.trim();
  if (aria !== undefined && aria !== "") return aria;
  const labelledby = doc.attr(element, "aria-labelledby");
  if (labelledby !== null) {
    const text = labelledby
      .split(/\s+/)
      .map((id) => {
        const target = doc.elements[doc.ids.get(id) ?? -1];
        return target === undefined ? "" : doc.textOf(target, { withAlt: true });
      })
      .join(" ")
      .trim();
    if (text !== "") return text;
  }
  const id = doc.attr(element, "id");
  if (id !== null) {
    const label = labels.get(id);
    if (label !== undefined && label !== "") return label;
  }
  const wrapping = doc.ancestor(element, new Set(["label"]));
  if (wrapping !== null) {
    const text = doc.textOf(wrapping, { withAlt: true });
    if (text !== "") return text;
  }
  return doc.attr(element, "title")?.trim() ?? "";
}

function labelMap(page: PageView): Map<string, string> {
  const labels = new Map<string, string>();
  for (const label of page.doc.byName("label")) {
    const target = page.doc.attr(label, "for");
    if (target !== null) labels.set(target, page.doc.textOf(label, { withAlt: true }));
  }
  return labels;
}

export function a11yLabels(context: CheckContext): CheckResult[] {
  const title = "Fields, buttons and links have names";
  const findings: Finding[] = [];
  let controls = 0;
  for (const page of context.pages) {
    const { doc } = page;
    const labels = labelMap(page);
    for (const element of page.scan.controls) {
      const type = (doc.attr(element, "type") ?? "text").toLowerCase();
      if (element.name === "input" && UNLABELLED_INPUT_TYPES.has(type)) continue;
      controls += 1;
      const location = context.locate(page, element);
      if (element.name === "button") {
        const name =
          doc.textOf(element, { withAlt: true }) || accessibleName(page, element, labels);
        if (name === "")
          findings.push({
            status: "fail",
            evidence: `${context.describe(location)}, a button has no words on it, so nobody can tell what it does.`,
            ...location,
            fixable: context.refillable(location),
          });
        continue;
      }
      const name = accessibleName(page, element, labels);
      if (name !== "") continue;
      const placeholder = doc.attr(element, "placeholder")?.trim() ?? "";
      findings.push({
        status: "fail",
        evidence:
          placeholder === ""
            ? `${context.describe(location)}, a <${element.name}> field has no label.`
            : `${context.describe(location)}, the field ${quote(placeholder, 40)} only has placeholder text, which disappears as soon as someone types.`,
        ...location,
        fixable: context.refillable(location),
      });
    }
    for (const link of page.scan.navigations) {
      if (link.element.name !== "a") continue;
      controls += 1;
      const name =
        doc.textOf(link.element, { withAlt: true }) || accessibleName(page, link.element, labels);
      if (name !== "") continue;
      const location = context.locate(page, link.element);
      findings.push({
        status: "fail",
        evidence: `${context.describe(location)}, a link has no words or image text, so screen readers read out its address.`,
        ...location,
      });
    }
  }
  return emit("a11y.labels", title, findings, {
    status: "pass",
    evidence:
      controls === 0
        ? "No fields, buttons or links need names."
        : `${plural(controls, "field, button and link", "fields, buttons and links")} checked; each has a name a screen reader can announce.`,
    measured: controls,
  });
}

const FILENAME_ALT =
  /^(?:[\w-]+\.(?:png|jpe?g|gif|webp|svg|avif)|image|img|photo|picture|graphic|untitled|dsc_?\d+|img_?\d+)$/i;

export function a11yAltText(context: CheckContext): CheckResult[] {
  const title = "Images have text alternatives";
  const findings: Finding[] = [];
  let images = 0;
  for (const page of context.pages) {
    const { doc } = page;
    const pictures = [
      ...doc.byName("img"),
      ...doc.byName("area"),
      ...doc
        .byName("input")
        .filter((input) => (doc.attr(input, "type") ?? "").toLowerCase() === "image"),
      ...doc.byName("svg"),
    ].sort((a, b) => a.index - b.index);
    const titles = doc.byName("title");
    for (const element of pictures) {
      if (element.name !== "svg") {
        images += 1;
        const alt = doc.attr(element, "alt");
        const where = context.locate(page, element);
        if (alt === null)
          findings.push({
            status: "fail",
            evidence: `${context.describe(where)}, an image has no alt text, so people who cannot see it get nothing.`,
            ...where,
            fixable: context.refillable(where),
          });
        else if (FILENAME_ALT.test(alt.trim()))
          findings.push({
            status: "warn",
            evidence: `${context.describe(where)}, an image's alt text is ${quote(alt, 40)}, which describes the file, not the picture.`,
            ...where,
            fixable: context.refillable(where),
          });
        continue;
      }
      if ((doc.attr(element, "role") ?? "") === "img") {
        images += 1;
        const named =
          (doc.attr(element, "aria-label") ?? "").trim() !== "" ||
          (doc.attr(element, "aria-labelledby") ?? "").trim() !== "" ||
          titles.some((child) => child.parent === element.index && doc.textOf(child) !== "");
        if (!named) {
          const where = context.locate(page, element);
          findings.push({
            status: "fail",
            evidence: `${context.describe(where)}, a chart or picture drawn in SVG has no title or label.`,
            ...where,
          });
        }
      }
    }
  }
  return emit("a11y.alt-text", title, findings, {
    status: "pass",
    evidence:
      images === 0
        ? `No images on ${plural(context.pages.length, "page")}.`
        : `${plural(images, "image")} checked; each has a text alternative.`,
    measured: images,
  });
}

type Rgb = readonly [number, number, number];

export function parseColour(value: string): Rgb | null {
  const text = value.trim().toLowerCase();
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/.exec(text)?.[1];
  if (hex !== undefined) {
    const full = hex.length === 3 ? hex.replace(/[0-9a-f]/g, "$&$&") : hex;
    return [0, 2, 4].map((at) => Number.parseInt(full.slice(at, at + 2), 16)) as unknown as Rgb;
  }
  const rgb =
    /^rgba?\(\s*(\d{1,3})[\s,]+(\d{1,3})[\s,]+(\d{1,3})\s*(?:[,/]\s*[\d.]+%?\s*)?\)$/.exec(text);
  if (rgb !== null)
    return [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])].map((part) =>
      Math.min(255, part),
    ) as unknown as Rgb;
  if (text === "white") return [255, 255, 255];
  if (text === "black") return [0, 0, 0];
  return null;
}

function luminance([r, g, b]: Rgb): number {
  const channel = (value: number) => {
    const c = value / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

export function contrastRatio(a: Rgb, b: Rgb): number {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (light + 0.05) / (dark + 0.05);
}

const FOREGROUND = /(?:^|-)(?:text|fg|ink|foreground|body|copy)(?:$|-)/;
const BACKGROUND = /(?:^|-)(?:bg|background|surface|paper|page|canvas)(?:$|-)/;

function themeColours(css: string, themeId: string): { fg: Rgb; bg: Rgb; names: string } | null {
  const selector = new RegExp(`\\[data-theme=["']?${themeId}["']?\\][^{]*\\{([^}]*)\\}`, "g");
  let fg: { name: string; rgb: Rgb } | null = null;
  let bg: { name: string; rgb: Rgb } | null = null;
  for (const block of css.matchAll(selector))
    for (const declaration of (block[1] ?? "").matchAll(/--([a-z0-9-]+)\s*:\s*([^;]+)/gi)) {
      const name = (declaration[1] ?? "").toLowerCase();
      const colour = parseColour(declaration[2] ?? "");
      if (colour === null) continue;
      if (fg === null && FOREGROUND.test(name) && !/muted|subtle|accent/.test(name))
        fg = { name, rgb: colour };
      else if (bg === null && BACKGROUND.test(name) && !name.includes("accent"))
        bg = { name, rgb: colour };
    }
  return fg === null || bg === null
    ? null
    : { fg: fg.rgb, bg: bg.rgb, names: `--${fg.name} on --${bg.name}` };
}

export function a11yContrast(context: CheckContext): CheckResult[] {
  const title = "Text has enough contrast";
  const findings: Finding[] = [];
  const theme = context.catalogue.themes.find(
    (candidate) => candidate.id === context.spec.theme.themeId,
  );
  if (theme === undefined)
    findings.push({
      status: "fail",
      evidence: `The theme ${quote(context.spec.theme.themeId, 30)} is not part of this kit, so its colours cannot be checked.`,
    });
  let measured: number | null = null;
  let names = "";
  if (theme !== undefined)
    for (const style of context.styles) {
      const colours = themeColours(style.css, theme.id);
      if (colours === null) continue;
      measured = Math.round(contrastRatio(colours.fg, colours.bg) * 100) / 100;
      names = colours.names;
      if (measured < 4.5)
        findings.push({
          status: "fail",
          evidence: `The ${theme.name} theme draws ${names} at ${measured.toFixed(2)}:1; body text needs at least 4.5:1.`,
          measured,
        });
      else if (measured < theme.minContrast)
        findings.push({
          status: "warn",
          evidence: `The ${theme.name} theme promises ${String(theme.minContrast)}:1 but its stylesheet gives ${measured.toFixed(2)}:1 (${names}).`,
          measured,
        });
      break;
    }
  for (const page of context.pages)
    for (const { element, style } of page.scan.inlineStyles) {
      if (!/(?:^|;)\s*(?:color|background(?:-color)?)\s*:/i.test(style)) continue;
      const location = context.locate(page, element);
      const fg = /(?:^|;)\s*color\s*:\s*([^;]+)/i.exec(style)?.[1];
      const bg = /(?:^|;)\s*background(?:-color)?\s*:\s*([^;]+)/i.exec(style)?.[1];
      const fgColour = fg === undefined ? null : parseColour(fg);
      const bgColour = bg === undefined ? null : parseColour(bg);
      if (fgColour !== null && bgColour !== null) {
        const ratio = contrastRatio(fgColour, bgColour);
        if (ratio < 4.5)
          findings.push({
            status: "fail",
            evidence: `${context.describe(location)}, text is drawn at ${ratio.toFixed(2)}:1 contrast; it needs 4.5:1.`,
            ...location,
            measured: Math.round(ratio * 100) / 100,
          });
        continue;
      }
      findings.push({
        status: "warn",
        evidence: `${context.describe(location)}, an element sets its own colours instead of the theme's, so its contrast is not guaranteed.`,
        ...location,
      });
    }
  const declared = theme?.minContrast ?? 0;
  return emit("a11y.contrast", title, findings, {
    status: "pass",
    evidence:
      measured === null
        ? `The ${theme?.name ?? "selected"} theme's text colours are designed for at least ${String(declared)}:1 contrast (WCAG AA asks for 4.5:1), and no element overrides them.`
        : `The ${theme?.name ?? "selected"} theme draws ${names} at ${measured.toFixed(2)}:1 (WCAG AA asks for 4.5:1).`,
    measured: measured ?? declared,
  });
}
