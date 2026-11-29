export interface TreeFile {
  kind: "file";
  path: string;
  name: string;
  depth: number;
}

export interface TreeFolder {
  kind: "folder";
  path: string;
  name: string;
  depth: number;
}

export type TreeRow = TreeFile | TreeFolder;

export function fileTree(paths: readonly string[]): TreeRow[] {
  const rows: TreeRow[] = [];
  const folders = new Set<string>();
  const sorted = [...paths].sort((a, b) => {
    const aParts = a.split("/");
    const bParts = b.split("/");
    const shared = Math.min(aParts.length, bParts.length) - 1;
    for (let index = 0; index < shared; index += 1) {
      const left = aParts[index] ?? "";
      const right = bParts[index] ?? "";
      if (left !== right) return left < right ? -1 : 1;
    }
    if (aParts.length !== bParts.length) return aParts.length > bParts.length ? -1 : 1;
    return a < b ? -1 : a > b ? 1 : 0;
  });
  for (const path of sorted) {
    const parts = path.split("/");
    for (let depth = 0; depth < parts.length - 1; depth += 1) {
      const folder = parts.slice(0, depth + 1).join("/");
      if (folders.has(folder)) continue;
      folders.add(folder);
      rows.push({ kind: "folder", path: folder, name: parts[depth] ?? folder, depth });
    }
    rows.push({ kind: "file", path, name: parts.at(-1) ?? path, depth: parts.length - 1 });
  }
  return rows;
}

export interface SearchHit {
  path: string;
  line: number;
  text: string;
  start: number;
  end: number;
}

export const SEARCH_LIMIT = 200;

export function searchFiles(
  files: readonly { path: string; content: string }[],
  query: string,
): { hits: SearchHit[]; truncated: boolean } {
  const needle = query.trim().toLowerCase();
  if (needle === "") return { hits: [], truncated: false };
  const hits: SearchHit[] = [];
  for (const file of files) {
    const lines = file.content.split("\n");
    for (let index = 0; index < lines.length; index += 1) {
      const line = lines[index] ?? "";
      const at = line.toLowerCase().indexOf(needle);
      if (at === -1) continue;
      if (hits.length >= SEARCH_LIMIT) return { hits, truncated: true };
      const from = Math.max(0, at - 40);
      const text = line.slice(from, at + needle.length + 80);
      hits.push({
        path: file.path,
        line: index + 1,
        text,
        start: at - from,
        end: at - from + needle.length,
      });
    }
  }
  return { hits, truncated: false };
}

const VOID_TAGS = new Set([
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

const RAW_TEXT_TAGS = new Set(["script", "style", "template", "textarea", "pre"]);

export function formatMarkup(source: string): string {
  const out: string[] = [];
  let depth = 0;
  const pad = () => "  ".repeat(Math.max(0, depth));
  const pattern = /<!--[\s\S]*?-->|<![^>]*>|<\/?[a-zA-Z][^>]*>|[^<]+|</g;
  let raw: string | null = null;
  let rawText = "";
  for (const match of source.matchAll(pattern)) {
    const token = match[0];
    if (raw !== null) {
      if (token.toLowerCase().startsWith(`</${raw}`)) {
        if (rawText.trim() !== "") out.push(`${pad()}${rawText.trim()}`);
        depth -= 1;
        out.push(`${pad()}${token}`);
        raw = null;
        rawText = "";
      } else rawText += token;
      continue;
    }
    if (token.startsWith("</")) {
      depth -= 1;
      out.push(`${pad()}${token}`);
      continue;
    }
    if (token.startsWith("<!") || !token.startsWith("<") || token === "<") {
      const text = token.replace(/\s+/g, " ").trim();
      if (text !== "") out.push(`${pad()}${text}`);
      continue;
    }
    const name = /^<([a-zA-Z][a-zA-Z0-9-]*)/.exec(token)?.[1]?.toLowerCase() ?? "";
    out.push(`${pad()}${token.replace(/\s+/g, " ")}`);
    if (VOID_TAGS.has(name) || token.endsWith("/>")) continue;
    depth += 1;
    if (RAW_TEXT_TAGS.has(name)) raw = name;
  }
  if (raw !== null && rawText.trim() !== "") out.push(`${pad()}${rawText.trim()}`);
  return `${out.join("\n")}\n`;
}

export type DiffLine =
  | { kind: "same"; text: string; left: number; right: number }
  | { kind: "added"; text: string; right: number }
  | { kind: "removed"; text: string; left: number };

export const DIFF_CELL_LIMIT = 4_000_000;

export function lineDiff(before: string, after: string): DiffLine[] | null {
  const a = before.split("\n");
  const b = after.split("\n");
  let prefix = 0;
  while (prefix < a.length && prefix < b.length && a[prefix] === b[prefix]) prefix += 1;
  let suffix = 0;
  while (
    suffix < a.length - prefix &&
    suffix < b.length - prefix &&
    a[a.length - 1 - suffix] === b[b.length - 1 - suffix]
  )
    suffix += 1;
  const left = a.slice(prefix, a.length - suffix);
  const right = b.slice(prefix, b.length - suffix);
  if ((left.length + 1) * (right.length + 1) > DIFF_CELL_LIMIT) return null;
  const width = right.length + 1;
  const table = new Uint32Array((left.length + 1) * width);
  for (let i = left.length - 1; i >= 0; i -= 1)
    for (let j = right.length - 1; j >= 0; j -= 1)
      table[i * width + j] =
        left[i] === right[j]
          ? (table[(i + 1) * width + j + 1] ?? 0) + 1
          : Math.max(table[(i + 1) * width + j] ?? 0, table[i * width + j + 1] ?? 0);
  const lines: DiffLine[] = [];
  for (let index = 0; index < prefix; index += 1)
    lines.push({ kind: "same", text: a[index] ?? "", left: index + 1, right: index + 1 });
  let i = 0;
  let j = 0;
  while (i < left.length || j < right.length) {
    if (i < left.length && j < right.length && left[i] === right[j]) {
      lines.push({
        kind: "same",
        text: left[i] ?? "",
        left: prefix + i + 1,
        right: prefix + j + 1,
      });
      i += 1;
      j += 1;
    } else if (
      j < right.length &&
      (i >= left.length || (table[i * width + j + 1] ?? 0) > (table[(i + 1) * width + j] ?? 0))
    ) {
      lines.push({ kind: "added", text: right[j] ?? "", right: prefix + j + 1 });
      j += 1;
    } else {
      lines.push({ kind: "removed", text: left[i] ?? "", left: prefix + i + 1 });
      i += 1;
    }
  }
  for (let index = 0; index < suffix; index += 1) {
    const leftLine = a.length - suffix + index;
    const rightLine = b.length - suffix + index;
    lines.push({ kind: "same", text: a[leftLine] ?? "", left: leftLine + 1, right: rightLine + 1 });
  }
  return lines;
}

export function diffStats(lines: readonly DiffLine[]): { added: number; removed: number } {
  let added = 0;
  let removed = 0;
  for (const line of lines) {
    if (line.kind === "added") added += 1;
    else if (line.kind === "removed") removed += 1;
  }
  return { added, removed };
}

export function languageOf(path: string): string | null {
  const extension = /\.([a-z0-9]+)$/i.exec(path)?.[1]?.toLowerCase() ?? null;
  return extension === "md" ? null : extension;
}
