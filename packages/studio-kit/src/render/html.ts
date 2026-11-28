const SAFE = Symbol("kit-safe-html");

export interface SafeHtml {
  readonly [SAFE]: true;
  readonly value: string;
}

export type HtmlPart =
  SafeHtml | string | number | boolean | null | undefined | readonly HtmlPart[];

function safe(value: string): SafeHtml {
  return { [SAFE]: true, value };
}

export function isSafeHtml(value: unknown): value is SafeHtml {
  return typeof value === "object" && value !== null && SAFE in value;
}

const ESCAPES: Readonly<Record<string, string>> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
  "`": "&#96;",
  "=": "&#61;",
};

export function cleanText(value: string): string {
  let out = "";
  for (const char of value) {
    const code = char.codePointAt(0) ?? 0;
    if (code === 0x09 || code === 0x0a) out += char;
    else if (code < 0x20 || code === 0x7f || (code >= 0x80 && code < 0xa0)) continue;
    else if (code >= 0xd800 && code <= 0xdfff) out += "�";
    else if ((code >= 0xfdd0 && code <= 0xfdef) || (code & 0xfffe) === 0xfffe) continue;
    else out += char;
  }
  return out;
}

export function escapeHtml(value: string): string {
  return cleanText(value).replace(/[&<>"'`=]/g, (char) => ESCAPES[char] ?? "");
}

function render(part: HtmlPart): string {
  if (part === null || part === undefined || part === false || part === true) return "";
  if (typeof part === "string") return escapeHtml(part);
  if (typeof part === "number") return Number.isFinite(part) ? String(part) : "";
  if (isSafeHtml(part)) return part.value;
  if (Array.isArray(part)) return part.map((item: HtmlPart) => render(item)).join("");
  return "";
}

const LAYOUT = new WeakMap<TemplateStringsArray, readonly string[]>();

export function compactMarkup(chunk: string): string {
  if (!chunk.includes("\n")) return chunk;
  if (chunk.trim() === "") return "";
  return chunk
    .replace(/>\s*\n\s*/g, ">")
    .replace(/\s*\n\s*</g, "<")
    .replace(/\s*\n\s*/g, " ");
}

function layout(strings: TemplateStringsArray): readonly string[] {
  let chunks = LAYOUT.get(strings);
  if (chunks === undefined) {
    chunks = strings.map(compactMarkup);
    LAYOUT.set(strings, chunks);
  }
  return chunks;
}

export function html(strings: TemplateStringsArray, ...parts: readonly HtmlPart[]): SafeHtml {
  const chunks = layout(strings);
  let out = chunks[0] ?? "";
  parts.forEach((part, index) => {
    out += render(part) + (chunks[index + 1] ?? "");
  });
  return safe(out);
}

export function join(parts: readonly HtmlPart[], separator: SafeHtml = html``): SafeHtml {
  return safe(
    parts
      .map((part) => render(part))
      .filter((value) => value !== "")
      .join(separator.value),
  );
}

export function when(condition: boolean, part: () => HtmlPart): HtmlPart {
  return condition ? part() : null;
}

export function toHtmlString(value: SafeHtml): string {
  return value.value;
}

export const EMPTY: SafeHtml = safe("");
