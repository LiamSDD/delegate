import { codeLanguage } from "./highlight";

export type MdInline =
  | { type: "text"; text: string }
  | { type: "strong"; children: MdInline[] }
  | { type: "em"; children: MdInline[] }
  | { type: "strike"; children: MdInline[] }
  | { type: "code"; text: string }
  | { type: "link"; href: string; external: boolean; children: MdInline[] }
  | { type: "break" };

export type MdAlign = "left" | "center" | "right" | null;

export type MdHeadingLevel = 1 | 2 | 3 | 4;

export interface MdListItem {
  checked: boolean | null;
  children: MdBlock[];
}

export type MdBlock =
  | { type: "heading"; level: MdHeadingLevel; children: MdInline[] }
  | { type: "paragraph"; children: MdInline[] }
  | { type: "list"; ordered: boolean; start: number; items: MdListItem[] }
  | { type: "code"; code: string; lang: string | null; filename: string | null; open: boolean }
  | { type: "blockquote"; children: MdBlock[] }
  | { type: "table"; align: MdAlign[]; header: MdInline[][]; rows: MdInline[][][] }
  | { type: "hr" };

export interface MdSection {
  block: MdBlock;
  source: string;
}

export interface SafeHref {
  href: string;
  external: boolean;
}

const MAX_DEPTH = 8;
const MAX_DESTINATION = 2048;
const MAX_INFO_ATTRIBUTES = 512;
const SAFE_PROTOCOLS: ReadonlySet<string> = new Set(["http:", "https:", "mailto:"]);

function hasControlOrSpace(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code <= 0x20 || code === 0x7f) return true;
  }
  return false;
}

export function safeHref(raw: string): SafeHref | null {
  const value = raw.trim();
  if (value === "" || hasControlOrSpace(value)) return null;
  if (value.startsWith("#")) return { href: value, external: false };
  if (value.startsWith("/")) {
    return { href: value, external: value.startsWith("//") || value.startsWith("/\\") };
  }
  const scheme = /^[a-z][a-z0-9+.-]*:/i.exec(value)?.[0].toLowerCase() ?? "";
  if (!SAFE_PROTOCOLS.has(scheme)) return null;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (!SAFE_PROTOCOLS.has(url.protocol)) return null;
  return { href: url.href, external: url.protocol !== "mailto:" };
}

interface Leading {
  columns: number;
  offset: number;
}

function leading(line: string): Leading {
  let columns = 0;
  let offset = 0;
  while (offset < line.length) {
    const char = line.charAt(offset);
    if (char === " ") columns += 1;
    else if (char === "\t") columns += 4 - (columns % 4);
    else break;
    offset += 1;
  }
  return { columns, offset };
}

function stripColumns(line: string, count: number): string {
  let columns = 0;
  let offset = 0;
  while (offset < line.length && columns < count) {
    const char = line.charAt(offset);
    if (char === " ") {
      columns += 1;
    } else if (char === "\t") {
      const width = 4 - (columns % 4);
      if (columns + width > count)
        return " ".repeat(columns + width - count) + line.slice(offset + 1);
      columns += width;
    } else {
      break;
    }
    offset += 1;
  }
  return line.slice(offset);
}

function isBlank(line: string): boolean {
  return line.trim() === "";
}

interface Fence {
  char: string;
  length: number;
  indent: number;
  info: string;
}

function fenceOpen(line: string): Fence | null {
  const { columns, offset } = leading(line);
  if (columns > 3) return null;
  const char = line.charAt(offset);
  if (char !== "`" && char !== "~") return null;
  let end = offset;
  while (line.charAt(end) === char) end += 1;
  const length = end - offset;
  if (length < 3) return null;
  const info = line.slice(end).trim();
  if (char === "`" && info.includes("`")) return null;
  return { char, length, indent: columns, info };
}

function fenceRun(line: string, fence: Fence): number {
  const { columns, offset } = leading(line);
  if (columns > 3) return -1;
  const rest = line.slice(offset).trimEnd();
  for (let index = 0; index < rest.length; index += 1) {
    if (rest.charAt(index) !== fence.char) return -1;
  }
  return rest.length;
}

function closesFence(line: string, fence: Fence): boolean {
  return fenceRun(line, fence) >= fence.length;
}

function filenameLanguage(filename: string): string | null {
  const base = filename.slice(filename.lastIndexOf("/") + 1);
  const dot = base.lastIndexOf(".");
  return dot === -1 || dot === base.length - 1 ? null : base.slice(dot + 1).toLowerCase();
}

function looksLikeFilename(word: string): boolean {
  if (word.includes("/") && word.includes(".")) return true;
  const extension = /^[\w-]+(?:\.[\w-]+)*\.([A-Za-z0-9]+)$/.exec(word)?.[1] ?? null;
  return extension !== null && codeLanguage(extension) !== null;
}

function titleAttribute(info: string): string | null {
  if (info.length > MAX_INFO_ATTRIBUTES) return null;
  const match = /(?:^|\s)(?:title|filename|file)=(?:"([^"]*)"|'([^']*)'|(\S+))/.exec(info);
  if (match === null) return null;
  const value = (match[1] ?? match[2] ?? match[3] ?? "").trim();
  return value === "" ? null : value;
}

function fenceInfo(info: string): { lang: string | null; filename: string | null } {
  const space = info.search(/\s/);
  const first = space === -1 ? info : info.slice(0, space);
  const titled = titleAttribute(info);
  if (first === "" || first.includes("=")) return { lang: null, filename: titled };
  const colon = first.indexOf(":");
  if (colon > 0) {
    const path = first.slice(colon + 1);
    return {
      lang: first.slice(0, colon).toLowerCase(),
      filename: titled ?? (path === "" ? null : path),
    };
  }
  if (looksLikeFilename(first)) return { lang: filenameLanguage(first), filename: titled ?? first };
  return { lang: first.toLowerCase(), filename: titled };
}

interface Heading {
  level: MdHeadingLevel;
  text: string;
}

function headingLevel(hashes: number): MdHeadingLevel {
  if (hashes <= 1) return 1;
  if (hashes === 2) return 2;
  if (hashes === 3) return 3;
  return 4;
}

function atxHeading(line: string): Heading | null {
  const { columns, offset } = leading(line);
  if (columns > 3) return null;
  let end = offset;
  while (line.charAt(end) === "#") end += 1;
  const hashes = end - offset;
  if (hashes < 1 || hashes > 6) return null;
  const after = line.charAt(end);
  if (after !== "" && after !== " " && after !== "\t") return null;
  const content = line.slice(end).trim();
  let close = content.length;
  while (close > 0 && content.charAt(close - 1) === "#") close -= 1;
  const beforeClose = content.charAt(close - 1);
  let text = content;
  if (close === 0) text = "";
  else if (close < content.length && (beforeClose === " " || beforeClose === "\t")) {
    text = content.slice(0, close).trimEnd();
  }
  return { level: headingLevel(hashes), text };
}

function isThematicBreak(line: string): boolean {
  const { columns, offset } = leading(line);
  if (columns > 3) return false;
  const marker = line.charAt(offset);
  if (marker !== "-" && marker !== "*" && marker !== "_") return false;
  let count = 0;
  for (let index = offset; index < line.length; index += 1) {
    const char = line.charAt(index);
    if (char === marker) count += 1;
    else if (char !== " " && char !== "\t") return false;
  }
  return count >= 3;
}

function quoteContent(line: string): string | null {
  const { columns, offset } = leading(line);
  if (columns > 3 || line.charAt(offset) !== ">") return null;
  const rest = line.slice(offset + 1);
  return rest.startsWith(" ") || rest.startsWith("\t") ? rest.slice(1) : rest;
}

interface ListMarker {
  ordered: boolean;
  start: number;
  indent: number;
  contentIndent: number;
  content: string;
  empty: boolean;
}

function isDigit(char: string): boolean {
  return char >= "0" && char <= "9";
}

function listMarker(line: string): ListMarker | null {
  const { columns, offset } = leading(line);
  const first = line.charAt(offset);
  let end = offset;
  let ordered = false;
  let start = 1;
  if (first === "-" || first === "*" || first === "+") {
    end = offset + 1;
  } else {
    while (end - offset < 9 && isDigit(line.charAt(end))) end += 1;
    const delimiter = line.charAt(end);
    if (end === offset || (delimiter !== "." && delimiter !== ")")) return null;
    start = Number.parseInt(line.slice(offset, end), 10);
    end += 1;
    ordered = true;
  }
  const after = line.charAt(end);
  if (after !== "" && after !== " " && after !== "\t") return null;
  const rest = line.slice(end);
  const gap = leading(rest);
  const content = rest.slice(gap.offset).trimEnd();
  const empty = content === "";
  const spacing = empty || gap.columns > 4 ? 1 : gap.columns;
  return {
    ordered,
    start,
    indent: columns,
    contentIndent: columns + (end - offset) + spacing,
    content,
    empty,
  };
}

function splitCells(line: string): string[] {
  let text = line.trim();
  if (text.startsWith("|")) text = text.slice(1);
  if (text.endsWith("|") && !text.endsWith("\\|")) text = text.slice(0, -1);
  const cells: string[] = [];
  let cell = "";
  for (let index = 0; index < text.length; index += 1) {
    const char = text.charAt(index);
    if (char === "\\" && text.charAt(index + 1) === "|") {
      cell += "|";
      index += 1;
    } else if (char === "|") {
      cells.push(cell.trim());
      cell = "";
    } else {
      cell += char;
    }
  }
  cells.push(cell.trim());
  return cells;
}

function delimiterAlign(line: string): MdAlign[] | null {
  const cells = splitCells(line);
  const align: MdAlign[] = [];
  for (const cell of cells) {
    if (!/^:?-+:?$/.test(cell)) return null;
    const left = cell.startsWith(":");
    const right = cell.endsWith(":");
    align.push(left && right ? "center" : right ? "right" : left ? "left" : null);
  }
  return align;
}

function tableAlign(lines: readonly string[], index: number): MdAlign[] | null {
  const header = lines[index] ?? "";
  const delimiter = lines[index + 1];
  if (!header.includes("|") || !delimiter?.includes("|")) return null;
  const align = delimiterAlign(delimiter);
  if (align?.length !== splitCells(header).length) return null;
  return align;
}

function interruptsParagraph(lines: readonly string[], index: number, depth: number): boolean {
  const line = lines[index] ?? "";
  if (fenceOpen(line) !== null || atxHeading(line) !== null || isThematicBreak(line)) return true;
  if (tableAlign(lines, index) !== null) return true;
  if (depth >= MAX_DEPTH) return false;
  if (quoteContent(line) !== null) return true;
  const marker = listMarker(line);
  return marker !== null && !marker.empty && (!marker.ordered || marker.start === 1);
}

interface Parsed {
  block: MdBlock;
  start: number;
  end: number;
}

function readFence(lines: readonly string[], start: number, fence: Fence): Parsed {
  const body: string[] = [];
  let index = start + 1;
  let open = true;
  while (index < lines.length) {
    const line = lines[index] ?? "";
    index += 1;
    if (closesFence(line, fence)) {
      open = false;
      break;
    }
    body.push(stripColumns(line, fence.indent));
  }
  if (open && body.length > 0) {
    const partial = fenceRun(body.at(-1) ?? "", fence);
    if (partial > 0 && partial < fence.length) body.pop();
  }
  const { lang, filename } = fenceInfo(fence.info);
  return {
    block: { type: "code", code: body.join("\n"), lang, filename, open },
    start,
    end: index,
  };
}

function readTable(lines: readonly string[], start: number, align: MdAlign[]): Parsed {
  const width = align.length;
  const row = (line: string): MdInline[][] => {
    const cells = splitCells(line).slice(0, width);
    while (cells.length < width) cells.push("");
    return cells.map((cell) => parseInline(cell));
  };
  const rows: MdInline[][][] = [];
  let index = start + 2;
  while (index < lines.length) {
    const line = lines[index] ?? "";
    if (isBlank(line) || !line.includes("|")) break;
    rows.push(row(line));
    index += 1;
  }
  return {
    block: { type: "table", align, header: row(lines[start] ?? ""), rows },
    start,
    end: index,
  };
}

function readQuote(lines: readonly string[], start: number, depth: number): Parsed {
  const inner: string[] = [];
  let index = start;
  while (index < lines.length) {
    const content = quoteContent(lines[index] ?? "");
    if (content === null) break;
    inner.push(content);
    index += 1;
  }
  return {
    block: {
      type: "blockquote",
      children: parseBlocks(inner, depth + 1).map((part) => part.block),
    },
    start,
    end: index,
  };
}

function listItem(lines: string[], depth: number): MdListItem {
  const task = /^\[([ xX])\](?:[ \t]+|$)/.exec(lines[0] ?? "");
  if (task === null)
    return { checked: null, children: parseBlocks(lines, depth + 1).map((part) => part.block) };
  const rest = [(lines[0] ?? "").slice(task[0].length), ...lines.slice(1)];
  return {
    checked: task[1] !== " ",
    children: parseBlocks(rest, depth + 1).map((part) => part.block),
  };
}

function readList(
  lines: readonly string[],
  start: number,
  first: ListMarker,
  depth: number,
): Parsed {
  const items: MdListItem[] = [];
  let marker = first;
  let index = start;
  let end: number;
  for (;;) {
    const body = [marker.content];
    let fence = fenceOpen(marker.content);
    let blanks = 0;
    let lastWasText = !marker.empty && fence === null;
    let cursor = index + 1;
    end = index + 1;
    while (cursor < lines.length) {
      const line = lines[cursor] ?? "";
      if (fence !== null) {
        const stripped = stripColumns(line, marker.contentIndent);
        for (; blanks > 0; blanks -= 1) body.push("");
        body.push(stripped);
        if (closesFence(stripped, fence)) fence = null;
        cursor += 1;
        end = cursor;
        continue;
      }
      if (isBlank(line)) {
        blanks += 1;
        cursor += 1;
        continue;
      }
      const { columns } = leading(line);
      const nested = listMarker(line);
      let belongs: boolean;
      if (nested !== null && !isThematicBreak(line)) belongs = columns >= marker.indent + 2;
      else if (columns > marker.indent) belongs = true;
      else belongs = blanks === 0 && lastWasText && !interruptsParagraph(lines, cursor, depth);
      if (!belongs) break;
      for (; blanks > 0; blanks -= 1) body.push("");
      const stripped = stripColumns(line, Math.min(columns, marker.contentIndent));
      body.push(stripped);
      fence = fenceOpen(stripped);
      lastWasText = fence === null;
      cursor += 1;
      end = cursor;
    }
    items.push(listItem(body, depth));
    const following = lines[cursor] ?? "";
    const next = listMarker(following);
    if (next?.ordered !== first.ordered || isThematicBreak(following)) break;
    marker = next;
    index = cursor;
  }
  return {
    block: { type: "list", ordered: first.ordered, start: first.start, items },
    start,
    end,
  };
}

function readParagraph(lines: readonly string[], start: number, depth: number): Parsed {
  const parts = [(lines[start] ?? "").trim()];
  let index = start + 1;
  while (index < lines.length) {
    const line = lines[index] ?? "";
    if (isBlank(line) || interruptsParagraph(lines, index, depth)) break;
    parts.push(line.trim());
    index += 1;
  }
  return {
    block: { type: "paragraph", children: parseInline(parts.join("\n")) },
    start,
    end: index,
  };
}

function parseBlocks(lines: readonly string[], depth: number): Parsed[] {
  const parsed: Parsed[] = [];
  let index = 0;
  while (index < lines.length) {
    const line = lines[index] ?? "";
    if (isBlank(line)) {
      index += 1;
      continue;
    }
    const part = readBlock(lines, index, depth);
    parsed.push(part);
    index = part.end;
  }
  return parsed;
}

function readBlock(lines: readonly string[], index: number, depth: number): Parsed {
  const line = lines[index] ?? "";
  const fence = fenceOpen(line);
  if (fence !== null) return readFence(lines, index, fence);
  const heading = atxHeading(line);
  if (heading !== null) {
    return {
      block: { type: "heading", level: heading.level, children: parseInline(heading.text) },
      start: index,
      end: index + 1,
    };
  }
  const align = tableAlign(lines, index);
  if (align !== null) return readTable(lines, index, align);
  if (isThematicBreak(line)) return { block: { type: "hr" }, start: index, end: index + 1 };
  if (depth < MAX_DEPTH) {
    if (quoteContent(line) !== null) return readQuote(lines, index, depth);
    const marker = listMarker(line);
    if (marker !== null) return readList(lines, index, marker, depth);
  }
  return readParagraph(lines, index, depth);
}

export function parseMarkdownSections(text: string): MdSection[] {
  const lines = text.split(/\r\n?|\n/);
  return parseBlocks(lines, 0).map((part) => ({
    block: part.block,
    source: lines.slice(part.start, part.end).join("\n"),
  }));
}

export function parseMarkdown(text: string): MdBlock[] {
  return parseMarkdownSections(text).map((section) => section.block);
}

type NodeKind = "root" | "text" | "code" | "break" | "strong" | "em" | "strike" | "link";

interface InlineNode {
  kind: NodeKind;
  text: string;
  href: string;
  external: boolean;
  parent: InlineNode | null;
  prev: InlineNode | null;
  next: InlineNode | null;
  first: InlineNode | null;
  last: InlineNode | null;
}

function createNode(kind: NodeKind, text = ""): InlineNode {
  return {
    kind,
    text,
    href: "",
    external: false,
    parent: null,
    prev: null,
    next: null,
    first: null,
    last: null,
  };
}

function appendChild(parent: InlineNode, child: InlineNode): void {
  child.parent = parent;
  child.prev = parent.last;
  child.next = null;
  if (parent.last === null) parent.first = child;
  else parent.last.next = child;
  parent.last = child;
}

function unlink(node: InlineNode): void {
  if (node.prev === null) {
    if (node.parent !== null) node.parent.first = node.next;
  } else {
    node.prev.next = node.next;
  }
  if (node.next === null) {
    if (node.parent !== null) node.parent.last = node.prev;
  } else {
    node.next.prev = node.prev;
  }
  node.parent = null;
  node.prev = null;
  node.next = null;
}

function insertAfter(anchor: InlineNode, node: InlineNode): void {
  node.parent = anchor.parent;
  node.prev = anchor;
  node.next = anchor.next;
  if (anchor.next === null) {
    if (anchor.parent !== null) anchor.parent.last = node;
  } else {
    anchor.next.prev = node;
  }
  anchor.next = node;
}

function moveSiblingsInto(
  target: InlineNode,
  from: InlineNode | null,
  until: InlineNode | null,
): void {
  let node = from;
  while (node !== null && node !== until) {
    const next = node.next;
    unlink(node);
    appendChild(target, node);
    node = next;
  }
}

type DelimiterChar = "*" | "_" | "~";

interface Delimiter {
  node: InlineNode;
  char: DelimiterChar;
  count: number;
  length: number;
  canOpen: boolean;
  canClose: boolean;
  prev: Delimiter | null;
  next: Delimiter | null;
}

interface Bracket {
  node: InlineNode;
  prev: Bracket | null;
  bottom: Delimiter | null;
  image: boolean;
  active: boolean;
}

const ASCII_PUNCTUATION = /^[!-/:-@[-`{-~]$/;
const UNICODE_PUNCTUATION = /^[\p{P}\p{S}]$/u;
const PLAIN_RUN = /[^\\`*_~[\]!<\nh]+/y;
const ANGLE_AUTOLINK = /<([A-Za-z][A-Za-z0-9+.-]{1,31}:[^\s<>]*)>/y;
const URL_TRAILING = new Set([".", ",", ":", ";", "!", "?", '"', "'", "*", "_", "~"]);
const URL_PRECEDERS = new Set(["", " ", "\t", "\n", "(", "*", "_", "~", '"', "'", "["]);

function isWhitespace(char: string): boolean {
  return char === "" || /^\s$/.test(char);
}

function isPunctuation(char: string): boolean {
  return char !== "" && UNICODE_PUNCTUATION.test(char);
}

function backtickRuns(source: string): Map<number, number[]> {
  const runs = new Map<number, number[]>();
  let index = 0;
  while (index < source.length) {
    if (source.charAt(index) !== "`") {
      index += 1;
      continue;
    }
    const start = index;
    while (source.charAt(index) === "`") index += 1;
    const length = index - start;
    const list = runs.get(length);
    if (list === undefined) runs.set(length, [start]);
    else list.push(start);
  }
  return runs;
}

function linkDestination(source: string, open: number): { raw: string; end: number } | null {
  if (source.charAt(open) !== "(") return null;
  let index = open + 1;
  const skipSpace = () => {
    while (
      source.charAt(index) === " " ||
      source.charAt(index) === "\t" ||
      source.charAt(index) === "\n"
    )
      index += 1;
  };
  skipSpace();
  let raw: string;
  if (source.charAt(index) === "<") {
    const close = source.indexOf(">", index + 1);
    if (close === -1 || close - index > MAX_DESTINATION) return null;
    raw = source.slice(index + 1, close);
    if (raw.includes("\n") || raw.includes("<")) return null;
    index = close + 1;
  } else {
    const begin = index;
    let depth = 0;
    while (index < source.length && index - begin <= MAX_DESTINATION) {
      const char = source.charAt(index);
      if (char === "\\" && ASCII_PUNCTUATION.test(source.charAt(index + 1))) {
        index += 2;
        continue;
      }
      if (char === "(") depth += 1;
      else if (char === ")") {
        if (depth === 0) break;
        depth -= 1;
      } else if (source.charCodeAt(index) <= 0x20) {
        break;
      }
      index += 1;
    }
    raw = source.slice(begin, index);
  }
  skipSpace();
  const quote = source.charAt(index);
  if (quote === '"' || quote === "'" || quote === "(") {
    const closer = quote === "(" ? ")" : quote;
    const close = source.indexOf(closer, index + 1);
    if (close === -1 || close - index > MAX_DESTINATION) return null;
    index = close + 1;
    skipSpace();
  }
  if (source.charAt(index) !== ")") return null;
  return { raw: raw.replace(/\\([!-/:-@[-`{-~])/g, "$1"), end: index + 1 };
}

export function parseInline(source: string): MdInline[] {
  const root = createNode("root");
  const runs = backtickRuns(source);
  const runCursor = new Map<number, number>();
  let delimiters: Delimiter | null = null;
  let brackets: Bracket | null = null;
  let plain = "";
  let index = 0;

  const flush = () => {
    if (plain === "") return;
    appendChild(root, createNode("text", plain));
    plain = "";
  };

  const appendNode = (node: InlineNode) => {
    flush();
    appendChild(root, node);
  };

  const linkNode = (target: SafeHref, label: string): InlineNode => {
    const link = createNode("link");
    link.href = target.href;
    link.external = target.external;
    appendChild(link, createNode("text", label));
    return link;
  };

  const closingRun = (length: number, from: number): number => {
    const list = runs.get(length) ?? [];
    let cursor = runCursor.get(length) ?? 0;
    while (cursor < list.length && (list[cursor] ?? 0) < from) cursor += 1;
    runCursor.set(length, cursor);
    return list[cursor] ?? -1;
  };

  const removeDelimiter = (delimiter: Delimiter) => {
    if (delimiter.prev !== null) delimiter.prev.next = delimiter.next;
    if (delimiter.next === null) delimiters = delimiter.prev;
    else delimiter.next.prev = delimiter.prev;
  };

  const processEmphasis = (bottom: Delimiter | null) => {
    if (delimiters === bottom) return;
    const openersBottom = new Map<string, Delimiter | null>();
    let closer: Delimiter | null = delimiters;
    while (closer !== null && closer.prev !== bottom) closer = closer.prev;
    while (closer !== null) {
      if (!closer.canClose) {
        closer = closer.next;
        continue;
      }
      const key = `${closer.char}${closer.canOpen ? "o" : "c"}${String(closer.length % 3)}`;
      const floor = openersBottom.has(key) ? (openersBottom.get(key) ?? null) : bottom;
      let opener: Delimiter | null = closer.prev;
      while (opener !== null && opener !== bottom && opener !== floor) {
        const oddMatch =
          (closer.canOpen || opener.canClose) &&
          closer.length % 3 !== 0 &&
          (opener.length + closer.length) % 3 === 0;
        if (opener.char === closer.char && opener.canOpen && !oddMatch) break;
        opener = opener.prev;
      }
      if (opener === null || opener === bottom || opener === floor) {
        const next: Delimiter | null = closer.next;
        openersBottom.set(key, closer.prev);
        if (!closer.canOpen) removeDelimiter(closer);
        closer = next;
        continue;
      }
      const use = closer.char === "~" || (closer.count >= 2 && opener.count >= 2) ? 2 : 1;
      opener.count -= use;
      closer.count -= use;
      opener.node.text = opener.node.text.slice(use);
      closer.node.text = closer.node.text.slice(use);
      const wrapper = createNode(closer.char === "~" ? "strike" : use === 2 ? "strong" : "em");
      moveSiblingsInto(wrapper, opener.node.next, closer.node);
      insertAfter(opener.node, wrapper);
      opener.next = closer;
      closer.prev = opener;
      if (opener.count === 0) {
        unlink(opener.node);
        removeDelimiter(opener);
      }
      if (closer.count === 0) {
        const next: Delimiter | null = closer.next;
        unlink(closer.node);
        removeDelimiter(closer);
        closer = next;
      }
    }
    while (delimiters !== null && delimiters !== bottom) removeDelimiter(delimiters);
  };

  const pushDelimiter = (char: DelimiterChar, start: number, end: number) => {
    const run = source.slice(start, end);
    const before = source.charAt(start - 1);
    const after = source.charAt(end);
    const leftFlanking =
      !isWhitespace(after) &&
      (!isPunctuation(after) || isWhitespace(before) || isPunctuation(before));
    const rightFlanking =
      !isWhitespace(before) &&
      (!isPunctuation(before) || isWhitespace(after) || isPunctuation(after));
    const canOpen =
      char === "_" ? leftFlanking && (!rightFlanking || isPunctuation(before)) : leftFlanking;
    const canClose =
      char === "_" ? rightFlanking && (!leftFlanking || isPunctuation(after)) : rightFlanking;
    const node = createNode("text", run);
    appendNode(node);
    if (!canOpen && !canClose) return;
    const delimiter: Delimiter = {
      node,
      char,
      count: run.length,
      length: run.length,
      canOpen,
      canClose,
      prev: delimiters,
      next: null,
    };
    if (delimiters !== null) delimiters.next = delimiter;
    delimiters = delimiter;
  };

  const closeBracket = () => {
    index += 1;
    const opener = brackets;
    if (opener === null) {
      plain += "]";
      return;
    }
    brackets = opener.prev;
    if (!opener.active) {
      plain += "]";
      return;
    }
    const destination = linkDestination(source, index);
    const target = destination === null ? null : safeHref(destination.raw);
    if (destination === null || target === null) {
      plain += "]";
      return;
    }
    flush();
    const link = createNode("link");
    link.href = target.href;
    link.external = target.external;
    moveSiblingsInto(link, opener.node.next, null);
    appendChild(root, link);
    processEmphasis(opener.bottom);
    unlink(opener.node);
    if (!opener.image) {
      for (let earlier = brackets; earlier?.active === true; earlier = earlier.prev)
        earlier.active = false;
    }
    index = destination.end;
  };

  const bareUrl = (): boolean => {
    if (!URL_PRECEDERS.has(source.charAt(index - 1))) return false;
    if (!source.startsWith("http://", index) && !source.startsWith("https://", index)) return false;
    let end = index;
    let opens = 0;
    let closes = 0;
    while (end < source.length) {
      const char = source.charAt(end);
      if (source.charCodeAt(end) <= 0x20 || char === "<" || char === ">" || char === "`") break;
      if (char === "]" && brackets !== null) break;
      if (char === "(") opens += 1;
      if (char === ")") closes += 1;
      end += 1;
    }
    while (end > index) {
      const char = source.charAt(end - 1);
      if (URL_TRAILING.has(char)) {
        end -= 1;
      } else if (char === ")" && closes > opens) {
        closes -= 1;
        end -= 1;
      } else {
        break;
      }
    }
    const url = source.slice(index, end);
    if (!/^https?:\/\/[\p{L}\p{N}]/u.test(url)) return false;
    const target = safeHref(url);
    if (target === null) return false;
    appendNode(linkNode(target, url));
    index = end;
    return true;
  };

  while (index < source.length) {
    const char = source.charAt(index);
    const next = source.charAt(index + 1);
    switch (char) {
      case "\\": {
        if (next === "\n") {
          appendNode(createNode("break"));
          index += 2;
        } else if (ASCII_PUNCTUATION.test(next)) {
          plain += next;
          index += 2;
        } else {
          plain += char;
          index += 1;
        }
        break;
      }
      case "`": {
        let end = index;
        while (source.charAt(end) === "`") end += 1;
        const length = end - index;
        const close = closingRun(length, end);
        if (close === -1) {
          plain += source.slice(index, end);
          index = end;
          break;
        }
        let code = source.slice(end, close).replace(/\n/g, " ");
        if (code.length > 1 && code.startsWith(" ") && code.endsWith(" ") && code.trim() !== "") {
          code = code.slice(1, -1);
        }
        appendNode(createNode("code", code));
        index = close + length;
        break;
      }
      case "*":
      case "_":
      case "~": {
        let end = index;
        while (source.charAt(end) === char) end += 1;
        if (char === "~" && end - index !== 2) plain += source.slice(index, end);
        else pushDelimiter(char, index, end);
        index = end;
        break;
      }
      case "!":
      case "[": {
        const image = char === "!";
        if (image && next !== "[") {
          plain += char;
          index += 1;
          break;
        }
        const node = createNode("text", image ? "![" : "[");
        appendNode(node);
        brackets = { node, prev: brackets, bottom: delimiters, image, active: true };
        index += image ? 2 : 1;
        break;
      }
      case "]": {
        closeBracket();
        break;
      }
      case "<": {
        ANGLE_AUTOLINK.lastIndex = index;
        const match = ANGLE_AUTOLINK.exec(source);
        const target = match === null ? null : safeHref(match[1] ?? "");
        if (match === null || target === null) {
          plain += char;
          index += 1;
          break;
        }
        appendNode(linkNode(target, match[1] ?? ""));
        index += match[0].length;
        break;
      }
      case "\n": {
        appendNode(createNode("break"));
        index += 1;
        break;
      }
      case "h": {
        if (!bareUrl()) {
          plain += char;
          index += 1;
        }
        break;
      }
      default: {
        PLAIN_RUN.lastIndex = index;
        const run = PLAIN_RUN.exec(source)?.[0] ?? char;
        plain += run;
        index += run.length;
      }
    }
  }
  flush();
  processEmphasis(null);
  return toInline(root, false);
}

function pushText(out: MdInline[], text: string): void {
  if (text === "") return;
  const last = out.at(-1);
  if (last?.type === "text") last.text += text;
  else out.push({ type: "text", text });
}

function pushAll(out: MdInline[], items: readonly MdInline[]): void {
  for (const item of items) {
    if (item.type === "text") pushText(out, item.text);
    else out.push(item);
  }
}

function toInline(parent: InlineNode, insideLink: boolean): MdInline[] {
  const out: MdInline[] = [];
  for (let node = parent.first; node !== null; node = node.next) {
    switch (node.kind) {
      case "text":
        pushText(out, node.text);
        break;
      case "code":
        out.push({ type: "code", text: node.text });
        break;
      case "break":
        out.push({ type: "break" });
        break;
      case "link":
        if (insideLink) pushAll(out, toInline(node, true));
        else
          out.push({
            type: "link",
            href: node.href,
            external: node.external,
            children: toInline(node, true),
          });
        break;
      case "strong":
      case "em":
      case "strike":
        out.push({ type: node.kind, children: toInline(node, insideLink) });
        break;
    }
  }
  return out;
}
