import { type HtmlDocument, type HtmlElement } from "../html/document";
import { schemeOf } from "../text/urls";

export interface ElementUrl {
  element: HtmlElement;
  attr: string;
  value: string;
}

export interface InlineScript {
  element: HtmlElement;
  src: string | null;
  type: string | null;
  inline: string;
  executable: boolean;
}

export interface CssUse {
  element: HtmlElement | null;
  css: string;
}

export interface OutputScan {
  scripts: InlineScript[];
  handlers: { element: HtmlElement; attr: string }[];
  embedded: HtmlElement[];
  bases: HtmlElement[];
  formActions: ElementUrl[];
  resources: ElementUrl[];
  navigations: ElementUrl[];
  scriptUrls: ElementUrl[];
  refreshes: { element: HtmlElement; content: string }[];
  css: CssUse[];
  controls: HtmlElement[];
  forms: HtmlElement[];
  inlineStyles: { element: HtmlElement; style: string }[];
  hidden: HtmlElement[];
  roles: HtmlElement[];
  attributed: HtmlElement[];
}

const NON_EXECUTABLE_SCRIPT_TYPES: ReadonlySet<string> = new Set([
  "application/json",
  "application/ld+json",
  "text/plain",
]);

const EMBEDDING_ELEMENTS: ReadonlySet<string> = new Set([
  "iframe",
  "frame",
  "frameset",
  "object",
  "embed",
  "applet",
  "portal",
  "fencedframe",
]);

const NON_LOADING_LINK_RELS: ReadonlySet<string> = new Set([
  "canonical",
  "alternate",
  "author",
  "license",
  "me",
  "help",
  "next",
  "prev",
  "search",
  "bookmark",
]);

const RESOURCE_ATTRIBUTES: Readonly<Record<string, readonly string[]>> = {
  script: ["src"],
  img: ["src", "srcset", "longdesc"],
  source: ["src", "srcset"],
  video: ["src", "poster"],
  audio: ["src"],
  track: ["src"],
  embed: ["src"],
  object: ["data", "codebase"],
  iframe: ["src"],
  frame: ["src"],
  input: ["src"],
  image: ["href", "xlink:href"],
  use: ["href", "xlink:href"],
  feimage: ["href", "xlink:href"],
  body: ["background"],
  table: ["background"],
  td: ["background"],
  a: ["ping"],
  area: ["ping"],
};

const URL_LIKE_ATTRIBUTES: ReadonlySet<string> = new Set([
  "href",
  "src",
  "action",
  "formaction",
  "data",
  "xlink:href",
  "poster",
  "srcset",
  "background",
  "cite",
  "to",
  "from",
  "values",
  "by",
  "codebase",
  "longdesc",
  "ping",
  "manifest",
]);

const EXECUTABLE_SCHEMES: ReadonlySet<string> = new Set([
  "javascript",
  "vbscript",
  "livescript",
  "jscript",
]);

export function isScriptUrl(value: string): boolean {
  const scheme = schemeOf(value);
  if (scheme === null) return false;
  if (EXECUTABLE_SCHEMES.has(scheme)) return true;
  return (
    scheme === "data" &&
    /^\s*data:\s*(?:text\/html|application\/xhtml|image\/svg|text\/javascript|application\/javascript)/i.test(
      value,
    )
  );
}

export function srcsetUrls(value: string): string[] {
  return value
    .split(",")
    .map((part) => part.trim().split(/\s+/)[0] ?? "")
    .filter((url) => url !== "");
}

export function scanOutput(doc: HtmlDocument): OutputScan {
  const scan: OutputScan = {
    scripts: [],
    handlers: [],
    embedded: [],
    bases: [],
    formActions: [],
    resources: [],
    navigations: [],
    scriptUrls: [],
    refreshes: [],
    css: [],
    controls: [],
    forms: [],
    inlineStyles: [],
    hidden: [],
    roles: [],
    attributed: [],
  };
  for (const element of doc.elements) {
    const name = element.name;
    if (name === "template") scan.hidden.push(element);
    if (element.attrs.length > 0) scan.attributed.push(element);
    for (const attr of element.attrs) {
      if (attr.name === "hidden" || (attr.name === "aria-hidden" && attr.value === "true"))
        scan.hidden.push(element);
      if (attr.name === "role") scan.roles.push(element);
      if (attr.name.startsWith("on") && attr.name.length > 2)
        scan.handlers.push({ element, attr: attr.name });
      if (attr.name === "style" && attr.value.trim() !== "") {
        scan.css.push({ element, css: attr.value });
        scan.inlineStyles.push({ element, style: attr.value });
      }
      if (attr.name === "srcdoc")
        scan.scriptUrls.push({ element, attr: attr.name, value: attr.value });
      if (
        (URL_LIKE_ATTRIBUTES.has(attr.name) || attr.name.endsWith(":href")) &&
        isScriptUrl(attr.value)
      )
        scan.scriptUrls.push({ element, attr: attr.name, value: attr.value });
    }
    if (EMBEDDING_ELEMENTS.has(name)) scan.embedded.push(element);
    if (name === "base") scan.bases.push(element);
    if (name === "form") {
      scan.forms.push(element);
      const action = doc.attr(element, "action");
      if (action !== null) scan.formActions.push({ element, attr: "action", value: action });
    }
    if (name === "input" || name === "select" || name === "textarea" || name === "button")
      scan.controls.push(element);
    if (name === "button" || name === "input") {
      const formaction = doc.attr(element, "formaction");
      if (formaction !== null)
        scan.formActions.push({ element, attr: "formaction", value: formaction });
    }
    if (name === "script") {
      const src = doc.attr(element, "src");
      const type = doc.attr(element, "type")?.trim().toLowerCase() ?? null;
      const inline = doc.tokens
        .slice(element.firstToken + 1, element.lastToken)
        .map((token) => (token.kind === "text" ? token.text : ""))
        .join("");
      const executable = type === null || type === "" || !NON_EXECUTABLE_SCRIPT_TYPES.has(type);
      scan.scripts.push({ element, src, type, inline, executable });
    }
    if (name === "style") {
      const css = doc.tokens
        .slice(element.firstToken + 1, element.lastToken)
        .map((token) => (token.kind === "text" ? token.text : ""))
        .join("");
      scan.css.push({ element, css });
    }
    if (name === "meta") {
      const equiv = doc.attr(element, "http-equiv")?.toLowerCase();
      if (equiv === "refresh")
        scan.refreshes.push({ element, content: doc.attr(element, "content") ?? "" });
    }
    if (name === "a" || name === "area") {
      const href = doc.attr(element, "href") ?? doc.attr(element, "xlink:href");
      if (href !== null) scan.navigations.push({ element, attr: "href", value: href });
    }
    if (name === "link") {
      const href = doc.attr(element, "href");
      const rels = (doc.attr(element, "rel") ?? "")
        .toLowerCase()
        .split(/\s+/)
        .filter((rel) => rel !== "");
      if (href !== null) {
        const loads = rels.length === 0 || rels.some((rel) => !NON_LOADING_LINK_RELS.has(rel));
        if (loads) scan.resources.push({ element, attr: "href", value: href });
        else scan.navigations.push({ element, attr: "href", value: href });
      }
      const imagesrcset = doc.attr(element, "imagesrcset");
      if (imagesrcset !== null)
        for (const url of srcsetUrls(imagesrcset))
          scan.resources.push({ element, attr: "imagesrcset", value: url });
    }
    const attributes = RESOURCE_ATTRIBUTES[name];
    if (attributes !== undefined)
      for (const attr of attributes) {
        const value = doc.attr(element, attr);
        if (value === null) continue;
        if (attr === "srcset")
          for (const url of srcsetUrls(value)) scan.resources.push({ element, attr, value: url });
        else if (attr === "ping")
          for (const url of value.split(/\s+/)) scan.resources.push({ element, attr, value: url });
        else scan.resources.push({ element, attr, value });
      }
  }
  return scan;
}

export interface CssFinding {
  urls: string[];
  imports: string[];
  executable: string[];
}

export function scanCss(css: string): CssFinding {
  const cleaned = css
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\\([0-9a-fA-F]{1,6})\s?/g, (_match, hex: string) => {
      const code = Number.parseInt(hex, 16);
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "";
    });
  const urls: string[] = [];
  for (const match of cleaned.matchAll(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^)]*?))\s*\)/gi))
    urls.push((match[1] ?? match[2] ?? match[3] ?? "").trim());
  for (const match of cleaned.matchAll(/image-set\(\s*(?:"([^"]*)"|'([^']*)')/gi))
    urls.push((match[1] ?? match[2] ?? "").trim());
  const imports: string[] = [];
  for (const match of cleaned.matchAll(
    /@import\s+(?:url\(\s*)?(?:"([^"]*)"|'([^']*)'|([^\s;)]+))/gi,
  ))
    imports.push((match[1] ?? match[2] ?? match[3] ?? "").trim());
  const executable: string[] = [];
  for (const match of cleaned.matchAll(
    /expression\s*\(|[\w-]*behaviou?r\s*:|-moz-binding\s*:|javascript\s*:/gi,
  ))
    if (!STANDARD_BEHAVIOUR_PROPERTY.test(match[0])) executable.push(match[0]);
  return { urls, imports, executable };
}

const STANDARD_BEHAVIOUR_PROPERTY = /^(?:scroll|overscroll|transition)-behavior\s*:$/i;

const RAW_DANGEROUS_NAMES = [
  "script",
  "iframe",
  "frame",
  "frameset",
  "object",
  "embed",
  "applet",
  "base",
  "portal",
  "fencedframe",
  "meta",
] as const;

const RAW_DANGEROUS =
  /<(script|iframe|frame|frameset|object|embed|applet|base|portal|fencedframe|meta)(?=[\s/>])/gi;

export function rawDangerousCounts(source: string): Map<string, number> {
  const counts = new Map<string, number>();
  for (const match of source.matchAll(RAW_DANGEROUS)) {
    const name = (match[1] ?? "").toLowerCase();
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  return counts;
}

export function parsedCounts(doc: HtmlDocument): Map<string, number> {
  const counts = new Map<string, number>();
  for (const name of RAW_DANGEROUS_NAMES) counts.set(name, doc.byName(name).length);
  return counts;
}

export const HIDING_STYLE =
  /(?:^|;)\s*(?:display\s*:\s*none|visibility\s*:\s*(?:hidden|collapse)|opacity\s*:\s*0(?:\.0+)?\s*(?:;|$|!)|font-size\s*:\s*(?:0|[01](?:\.\d+)?px|0?\.\d+(?:em|rem))\s*(?:;|$|!)|text-indent\s*:\s*-\d{3,}|(?:left|top|right)\s*:\s*-\d{3,}|clip(?:-path)?\s*:\s*(?:rect\(\s*0|inset\(\s*(?:50%|100%))|(?:height|width|max-height|max-width)\s*:\s*0(?:px)?\s*(?:;|$|!)|color\s*:\s*transparent|transform\s*:\s*scale\(\s*0(?:\.0+)?\s*\))/i;

export function isHidingStyle(style: string): boolean {
  return HIDING_STYLE.test(style);
}
