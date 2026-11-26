export interface HtmlAttribute {
  name: string;
  value: string;
}

export type HtmlToken =
  | { kind: "open"; tag: string; attributes: HtmlAttribute[]; selfClosing: boolean }
  | { kind: "close"; tag: string }
  | { kind: "text"; text: string; raw: "script" | "style" | null }
  | { kind: "comment"; text: string };

const NAMED_ENTITIES: Readonly<Record<string, string>> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: "\u00a0",
  shy: "\u00ad",
  colon: ":",
  sol: "/",
  period: ".",
  commat: "@",
  lpar: "(",
  rpar: ")",
  tab: "\t",
  newline: "\n",
  zwj: "\u200d",
  zwnj: "\u200c",
};

export function decodeEntities(input: string): string {
  return input.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);?/gi, (match, body: string) => {
    if (body.startsWith("#x") || body.startsWith("#X")) {
      const code = Number.parseInt(body.slice(2), 16);
      return Number.isFinite(code) && code <= 0x10ffff ? String.fromCodePoint(code) : match;
    }
    if (body.startsWith("#")) {
      const code = Number.parseInt(body.slice(1), 10);
      return Number.isFinite(code) && code <= 0x10ffff ? String.fromCodePoint(code) : match;
    }
    return NAMED_ENTITIES[body.toLowerCase()] ?? match;
  });
}

const RAW_TEXT = new Set(["script", "style"]);
const SKIP_TEXT = new Set(["textarea", "title"]);

function readAttributes(source: string): { attributes: HtmlAttribute[]; selfClosing: boolean } {
  const attributes: HtmlAttribute[] = [];
  let index = 0;
  let selfClosing = false;
  while (index < source.length) {
    const char = source.charAt(index);
    if (/[\s/]/.test(char)) {
      if (char === "/" && source.slice(index + 1).trim() === "") selfClosing = true;
      index += 1;
      continue;
    }
    const nameMatch = /^[^\s/>=]+/.exec(source.slice(index));
    if (nameMatch === null) {
      index += 1;
      continue;
    }
    const name = nameMatch[0].toLowerCase();
    index += nameMatch[0].length;
    while (/\s/.test(source.charAt(index))) index += 1;
    let value = "";
    if (source.charAt(index) === "=") {
      index += 1;
      while (/\s/.test(source.charAt(index))) index += 1;
      const quote = source.charAt(index);
      if (quote === '"' || quote === "'") {
        const end = source.indexOf(quote, index + 1);
        const stop = end === -1 ? source.length : end;
        value = source.slice(index + 1, stop);
        index = stop + 1;
      } else {
        const bare = /^[^\s>]*/.exec(source.slice(index))?.[0] ?? "";
        value = bare;
        index += bare.length;
      }
    }
    attributes.push({ name, value: decodeEntities(value) });
  }
  return { attributes, selfClosing };
}

function findTagEnd(html: string, from: number): number {
  let quote: string | null = null;
  for (let index = from; index < html.length; index += 1) {
    const char = html.charAt(index);
    if (quote !== null) {
      if (char === quote) quote = null;
    } else if (char === '"' || char === "'") {
      quote = char;
    } else if (char === ">") {
      return index;
    }
  }
  return -1;
}

export function tokenizeHtml(html: string): HtmlToken[] {
  const tokens: HtmlToken[] = [];
  let index = 0;
  const pushText = (text: string, raw: "script" | "style" | null) => {
    if (text !== "")
      tokens.push({ kind: "text", text: raw === null ? decodeEntities(text) : text, raw });
  };
  while (index < html.length) {
    const lt = html.indexOf("<", index);
    if (lt === -1) {
      pushText(html.slice(index), null);
      break;
    }
    pushText(html.slice(index, lt), null);
    if (html.startsWith("<!--", lt)) {
      const end = html.indexOf("-->", lt + 4);
      const stop = end === -1 ? html.length : end;
      tokens.push({ kind: "comment", text: html.slice(lt + 4, stop) });
      index = end === -1 ? html.length : end + 3;
      continue;
    }
    if (html.startsWith("<!", lt) || html.startsWith("<?", lt)) {
      const end = html.indexOf(">", lt);
      index = end === -1 ? html.length : end + 1;
      continue;
    }
    const close = html.charAt(lt + 1) === "/";
    const nameMatch = /^[a-zA-Z][a-zA-Z0-9:-]*/.exec(html.slice(lt + (close ? 2 : 1)));
    if (nameMatch === null) {
      pushText("<", null);
      index = lt + 1;
      continue;
    }
    const tag = nameMatch[0].toLowerCase();
    const end = findTagEnd(html, lt);
    if (end === -1) {
      pushText(html.slice(lt), null);
      break;
    }
    if (close) {
      tokens.push({ kind: "close", tag });
      index = end + 1;
      continue;
    }
    const body = html.slice(lt + 1 + nameMatch[0].length, end);
    const { attributes, selfClosing } = readAttributes(body);
    tokens.push({ kind: "open", tag, attributes, selfClosing });
    index = end + 1;
    if (RAW_TEXT.has(tag) || SKIP_TEXT.has(tag)) {
      const closing = new RegExp(`</${tag}\\s*>`, "i").exec(html.slice(index));
      const stop = closing === null ? html.length : index + closing.index;
      const raw = tag === "script" ? "script" : tag === "style" ? "style" : null;
      pushText(html.slice(index, stop), raw);
      if (closing !== null) tokens.push({ kind: "close", tag });
      index = closing === null ? html.length : stop + closing[0].length;
    }
  }
  return tokens;
}

export function attribute(token: { attributes: HtmlAttribute[] }, name: string): string | null {
  return token.attributes.find((entry) => entry.name === name)?.value ?? null;
}
