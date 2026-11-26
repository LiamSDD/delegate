export interface HtmlAttribute {
  name: string;
  value: string;
  raw: string | null;
}

export type HtmlToken =
  | {
      kind: "start";
      name: string;
      attrs: HtmlAttribute[];
      selfClosing: boolean;
      start: number;
      end: number;
    }
  | { kind: "end"; name: string; start: number; end: number }
  | { kind: "text"; text: string; raw: boolean; start: number; end: number }
  | { kind: "comment"; text: string; start: number; end: number }
  | { kind: "doctype"; text: string; start: number; end: number };

export interface HtmlTokenError {
  message: string;
  offset: number;
}

export interface TokenizedHtml {
  tokens: HtmlToken[];
  errors: HtmlTokenError[];
}

export const VOID_ELEMENTS: ReadonlySet<string> = new Set([
  "area",
  "base",
  "br",
  "col",
  "embed",
  "hr",
  "img",
  "input",
  "link",
  "meta",
  "source",
  "track",
  "wbr",
]);

const RAW_TEXT_ELEMENTS: ReadonlySet<string> = new Set([
  "script",
  "style",
  "xmp",
  "iframe",
  "noembed",
  "noframes",
  "noscript",
]);

const ESCAPABLE_RAW_TEXT_ELEMENTS: ReadonlySet<string> = new Set(["textarea", "title"]);

const NAMED_ENTITIES: Readonly<Record<string, string>> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: "\u00a0",
  colon: ":",
  sol: "/",
  tab: "\t",
  newline: "\n",
  lpar: "(",
  rpar: ")",
  period: ".",
  comma: ",",
  num: "#",
  equals: "=",
  copy: "©",
  reg: "®",
  middot: "·",
  mdash: "—",
  ndash: "–",
  hellip: "…",
  lsquo: "‘",
  rsquo: "’",
  ldquo: "“",
  rdquo: "”",
  shy: "\u00ad",
  zwj: "\u200d",
  zwnj: "\u200c",
};

function isAsciiWhitespace(code: number): boolean {
  return code === 0x20 || code === 0x09 || code === 0x0a || code === 0x0c || code === 0x0d;
}

function isAsciiLetter(code: number): boolean {
  return (code >= 0x41 && code <= 0x5a) || (code >= 0x61 && code <= 0x7a);
}

function codePointText(code: number): string {
  if (code === 0 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) return "�";
  return String.fromCodePoint(code);
}

export function decodeEntities(value: string): string {
  if (!value.includes("&")) return value;
  return value.replace(
    /&(?:#[xX]([0-9a-fA-F]{1,6});?|#([0-9]{1,7});?|([A-Za-z][A-Za-z0-9]{1,31});)/g,
    (match, hex: string | undefined, decimal: string | undefined, name: string | undefined) => {
      if (hex !== undefined) return codePointText(Number.parseInt(hex, 16));
      if (decimal !== undefined) return codePointText(Number.parseInt(decimal, 10));
      if (name !== undefined) return NAMED_ENTITIES[name.toLowerCase()] ?? match;
      return match;
    },
  );
}

function indexOfInsensitive(source: string, needle: string, from: number): number {
  const lower = needle.toLowerCase();
  let at = from;
  for (;;) {
    const found = source.indexOf("</", at);
    if (found === -1) return -1;
    if (source.slice(found, found + lower.length).toLowerCase() === lower) {
      const after = source.charCodeAt(found + lower.length);
      if (Number.isNaN(after) || isAsciiWhitespace(after) || after === 0x2f || after === 0x3e)
        return found;
    }
    at = found + 2;
  }
}

export function tokenizeHtml(source: string): TokenizedHtml {
  const tokens: HtmlToken[] = [];
  const errors: HtmlTokenError[] = [];
  const length = source.length;
  let index = 0;
  let foreignDepth = 0;

  const pushText = (start: number, end: number, raw: boolean) => {
    if (end <= start) return;
    const slice = source.slice(start, end);
    tokens.push({ kind: "text", text: raw ? slice : decodeEntities(slice), raw, start, end });
  };

  while (index < length) {
    const lt = source.indexOf("<", index);
    if (lt === -1) {
      pushText(index, length, false);
      break;
    }
    pushText(index, lt, false);
    const next = source.charCodeAt(lt + 1);

    if (next === 0x21) {
      if (source.startsWith("<!--", lt)) {
        const close = source.indexOf("-->", lt + 4);
        if (close === -1) {
          errors.push({ message: "a comment is never closed", offset: lt });
          tokens.push({ kind: "comment", text: source.slice(lt + 4), start: lt, end: length });
          index = length;
        } else {
          tokens.push({
            kind: "comment",
            text: source.slice(lt + 4, close),
            start: lt,
            end: close + 3,
          });
          index = close + 3;
        }
        continue;
      }
      const close = source.indexOf(">", lt + 2);
      const end = close === -1 ? length : close + 1;
      const body = source.slice(lt + 2, close === -1 ? length : close);
      if (/^doctype\b/i.test(body)) tokens.push({ kind: "doctype", text: body, start: lt, end });
      else {
        errors.push({ message: "markup that is neither a comment nor a doctype", offset: lt });
        tokens.push({ kind: "comment", text: body, start: lt, end });
      }
      index = end;
      continue;
    }

    if (next === 0x2f) {
      if (!isAsciiLetter(source.charCodeAt(lt + 2))) {
        const close = source.indexOf(">", lt + 2);
        const end = close === -1 ? length : close + 1;
        errors.push({ message: "an end tag without a name", offset: lt });
        tokens.push({ kind: "comment", text: source.slice(lt + 2, end - 1), start: lt, end });
        index = end;
        continue;
      }
      let cursor = lt + 2;
      while (cursor < length) {
        const code = source.charCodeAt(cursor);
        if (isAsciiWhitespace(code) || code === 0x2f || code === 0x3e) break;
        cursor += 1;
      }
      const name = source.slice(lt + 2, cursor).toLowerCase();
      const close = source.indexOf(">", cursor);
      if (close === -1) {
        errors.push({ message: `the end tag </${name}> is cut off`, offset: lt });
        index = length;
        continue;
      }
      if (source.slice(cursor, close).trim() !== "")
        errors.push({ message: `the end tag </${name}> carries attributes`, offset: lt });
      tokens.push({ kind: "end", name, start: lt, end: close + 1 });
      if ((name === "svg" || name === "math") && foreignDepth > 0) foreignDepth -= 1;
      index = close + 1;
      continue;
    }

    if (!isAsciiLetter(next)) {
      errors.push({ message: "a bare < in text", offset: lt });
      pushText(lt, lt + 1, false);
      index = lt + 1;
      continue;
    }

    let cursor = lt + 1;
    while (cursor < length) {
      const code = source.charCodeAt(cursor);
      if (isAsciiWhitespace(code) || code === 0x2f || code === 0x3e) break;
      cursor += 1;
    }
    const name = source.slice(lt + 1, cursor).toLowerCase();
    const attrs: HtmlAttribute[] = [];
    const seen = new Set<string>();
    let selfClosing = false;
    let closed = false;
    while (cursor < length) {
      let code = source.charCodeAt(cursor);
      if (isAsciiWhitespace(code)) {
        cursor += 1;
        continue;
      }
      if (code === 0x3e) {
        closed = true;
        cursor += 1;
        break;
      }
      if (code === 0x2f) {
        if (source.charCodeAt(cursor + 1) === 0x3e) {
          selfClosing = true;
          closed = true;
          cursor += 2;
          break;
        }
        cursor += 1;
        continue;
      }
      const nameStart = cursor;
      cursor += 1;
      while (cursor < length) {
        code = source.charCodeAt(cursor);
        if (isAsciiWhitespace(code) || code === 0x2f || code === 0x3e || code === 0x3d) break;
        cursor += 1;
      }
      const attrName = source.slice(nameStart, cursor).toLowerCase();
      if (/["'<]/.test(attrName))
        errors.push({ message: `<${name}> has a malformed attribute name`, offset: nameStart });
      let probe = cursor;
      while (probe < length && isAsciiWhitespace(source.charCodeAt(probe))) probe += 1;
      let raw: string | null = null;
      if (source.charCodeAt(probe) === 0x3d) {
        probe += 1;
        while (probe < length && isAsciiWhitespace(source.charCodeAt(probe))) probe += 1;
        const quote = source.charCodeAt(probe);
        if (quote === 0x22 || quote === 0x27) {
          const end = source.indexOf(quote === 0x22 ? '"' : "'", probe + 1);
          if (end === -1) {
            errors.push({ message: `<${name}> has an attribute that never closes`, offset: probe });
            raw = source.slice(probe + 1);
            cursor = length;
          } else {
            raw = source.slice(probe + 1, end);
            cursor = end + 1;
            const after = source.charCodeAt(cursor);
            if (
              !Number.isNaN(after) &&
              !isAsciiWhitespace(after) &&
              after !== 0x3e &&
              after !== 0x2f
            )
              errors.push({ message: `<${name}> runs two attributes together`, offset: cursor });
          }
        } else {
          const valueStart = probe;
          while (probe < length) {
            const code2 = source.charCodeAt(probe);
            if (isAsciiWhitespace(code2) || code2 === 0x3e) break;
            probe += 1;
          }
          raw = source.slice(valueStart, probe);
          if (/["'<=`]/.test(raw))
            errors.push({
              message: `<${name}> has an unquoted value with markup in it`,
              offset: valueStart,
            });
          cursor = probe;
        }
      }
      if (seen.has(attrName))
        errors.push({ message: `<${name}> repeats the attribute ${attrName}`, offset: nameStart });
      else {
        seen.add(attrName);
        attrs.push({ name: attrName, value: raw === null ? "" : decodeEntities(raw), raw });
      }
    }
    if (!closed) {
      errors.push({ message: `the tag <${name}> is cut off`, offset: lt });
      index = length;
      continue;
    }
    tokens.push({ kind: "start", name, attrs, selfClosing, start: lt, end: cursor });
    index = cursor;
    if (foreignDepth > 0) {
      if ((name === "svg" || name === "math") && !selfClosing) foreignDepth += 1;
      continue;
    }
    if (name === "svg" || name === "math") {
      if (!selfClosing) foreignDepth = 1;
      continue;
    }

    if (name === "plaintext") {
      pushText(index, length, true);
      index = length;
      continue;
    }
    const raw = RAW_TEXT_ELEMENTS.has(name);
    if (raw || ESCAPABLE_RAW_TEXT_ELEMENTS.has(name)) {
      const close = indexOfInsensitive(source, `</${name}`, index);
      if (close === -1) {
        errors.push({ message: `<${name}> is never closed`, offset: lt });
        pushText(index, length, raw);
        index = length;
        continue;
      }
      pushText(index, close, raw);
      index = close;
    }
  }
  return { tokens, errors };
}

export function attribute(attrs: readonly HtmlAttribute[], name: string): string | null {
  for (const attr of attrs) if (attr.name === name) return attr.value;
  return null;
}
