import { strFromU8, unzipSync, type UnzipFileInfo } from "fflate";

import { decodeEntities, decodeText, tidy } from "./text";

export const ZIP_LIMITS = {
  entryBytes: 16 * 1024 * 1024,
  totalBytes: 48 * 1024 * 1024,
  textEntryBytes: 1024 * 1024,
  listed: 200,
  sheetRows: 400,
} as const;

export class ZipReadError extends Error {
  override readonly name = "ZipReadError";
}

export interface ZipListing {
  names: string[];
  total: number;
}

export function openZip(
  bytes: Uint8Array,
  wanted: (name: string) => boolean,
  maxEntryBytes: number = ZIP_LIMITS.entryBytes,
): { files: Record<string, Uint8Array>; listing: ZipListing } {
  const names: string[] = [];
  let total = 0;
  let inflated = 0;
  try {
    const files = unzipSync(bytes, {
      filter: (file: UnzipFileInfo) => {
        total += 1;
        if (names.length < ZIP_LIMITS.listed) names.push(file.name);
        if (!wanted(file.name) || file.originalSize > maxEntryBytes) return false;
        if (inflated + file.originalSize > ZIP_LIMITS.totalBytes) return false;
        inflated += file.originalSize;
        return true;
      },
    });
    return { files, listing: { names, total } };
  } catch {
    throw new ZipReadError("the archive is damaged or uses an unsupported compression");
  }
}

function xml(files: Record<string, Uint8Array>, name: string): string | undefined {
  const entry = files[name];
  return entry === undefined ? undefined : strFromU8(entry);
}

function attribute(tag: string, name: string): string | undefined {
  const match = new RegExp(`\\s${name}="([^"]*)"`).exec(tag);
  return match?.[1] === undefined ? undefined : decodeEntities(match[1]);
}

export function docxText(bytes: Uint8Array): string {
  const { files } = openZip(bytes, (name) => name === "word/document.xml");
  const body = xml(files, "word/document.xml");
  if (body === undefined) throw new ZipReadError("the document has no word/document.xml");
  let out = "";
  for (const match of body.matchAll(
    /<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>|<w:tab\/>|<w:br\b[^>]*\/>|<\/w:p>|<\/w:tr>|<\/w:tc>/g,
  )) {
    const token = match[0];
    if (match[1] !== undefined) out += decodeEntities(match[1]);
    else if (token === "<w:tab/>" || token === "</w:tc>") out += "\t";
    else out += "\n";
  }
  return tidy(out);
}

function slideNumber(name: string): number {
  const match = /slide(\d+)\.xml$/.exec(name);
  return match?.[1] === undefined ? 0 : Number.parseInt(match[1], 10);
}

export function pptxText(bytes: Uint8Array): string {
  const { files } = openZip(bytes, (name) => /^ppt\/slides\/slide\d+\.xml$/.test(name));
  const slides = Object.keys(files).sort((a, b) => slideNumber(a) - slideNumber(b));
  if (slides.length === 0) throw new ZipReadError("the presentation has no slides");
  return slides
    .map((name) => {
      const body = xml(files, name) ?? "";
      let text = "";
      for (const match of body.matchAll(/<a:t>([^<]*)<\/a:t>|<\/a:p>/g))
        text += match[1] === undefined ? "\n" : decodeEntities(match[1]);
      return `Slide ${String(slideNumber(name))}:\n${tidy(text)}`;
    })
    .join("\n\n");
}

function csvCell(value: string): string {
  return /[",\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

function columnIndex(reference: string | undefined, fallback: number): number {
  const letters = reference === undefined ? undefined : /^([A-Z]+)/.exec(reference)?.[1];
  if (letters === undefined) return fallback;
  let index = 0;
  for (const letter of letters) index = index * 26 + (letter.charCodeAt(0) - 64);
  return index - 1;
}

function sharedStrings(files: Record<string, Uint8Array>): string[] {
  const body = xml(files, "xl/sharedStrings.xml");
  if (body === undefined) return [];
  return [...body.matchAll(/<si>([\s\S]*?)<\/si>/g)].map((item) =>
    [...(item[1] ?? "").matchAll(/<t(?:\s[^>]*)?>([^<]*)<\/t>/g)]
      .map((run) => decodeEntities(run[1] ?? ""))
      .join(""),
  );
}

function workbookSheets(files: Record<string, Uint8Array>): { name: string; path: string }[] {
  const workbook = xml(files, "xl/workbook.xml") ?? "";
  const rels = xml(files, "xl/_rels/workbook.xml.rels") ?? "";
  const targets = new Map<string, string>();
  for (const match of rels.matchAll(/<Relationship\b[^>]*>/g)) {
    const id = attribute(match[0], "Id");
    const target = attribute(match[0], "Target");
    if (id === undefined || target === undefined) continue;
    targets.set(id, target.startsWith("/") ? target.slice(1) : `xl/${target}`);
  }
  const sheets: { name: string; path: string }[] = [];
  for (const match of workbook.matchAll(/<sheet\b[^>]*>/g)) {
    const name = attribute(match[0], "name") ?? `Sheet ${String(sheets.length + 1)}`;
    const id = attribute(match[0], "r:id");
    const path = id === undefined ? undefined : targets.get(id);
    if (path !== undefined) sheets.push({ name, path });
  }
  return sheets;
}

function sheetRows(body: string, strings: readonly string[]): string[] {
  const rows: string[] = [];
  for (const row of body.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)) {
    if (rows.length >= ZIP_LIMITS.sheetRows) break;
    const cells: string[] = [];
    let position = 0;
    for (const cell of (row[1] ?? "").matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const tag = `<c${cell[1] ?? ""}>`;
      const inner = cell[2] ?? "";
      const type = attribute(tag, "t");
      const index = Math.min(columnIndex(attribute(tag, "r"), position), 255);
      const raw = /<v>([^<]*)<\/v>/.exec(inner)?.[1];
      const value =
        type === "s"
          ? (strings[Number.parseInt(raw ?? "", 10)] ?? "")
          : type === "inlineStr"
            ? [...inner.matchAll(/<t(?:\s[^>]*)?>([^<]*)<\/t>/g)]
                .map((run) => decodeEntities(run[1] ?? ""))
                .join("")
            : type === "b"
              ? raw === "1"
                ? "TRUE"
                : raw === "0"
                  ? "FALSE"
                  : ""
              : decodeEntities(raw ?? "");
      while (cells.length < index) cells.push("");
      cells[index] = csvCell(value);
      position = index + 1;
    }
    if (cells.some((cell) => cell !== "")) rows.push(cells.join(","));
  }
  return rows;
}

export function xlsxText(bytes: Uint8Array): string {
  const { files } = openZip(
    bytes,
    (name) =>
      name === "xl/workbook.xml" ||
      name === "xl/_rels/workbook.xml.rels" ||
      name === "xl/sharedStrings.xml" ||
      /^xl\/worksheets\/[^/]+\.xml$/.test(name),
  );
  const sheets = workbookSheets(files);
  if (sheets.length === 0) throw new ZipReadError("the workbook has no sheets");
  const strings = sharedStrings(files);
  return sheets
    .map((sheet) => {
      const rows = sheetRows(xml(files, sheet.path) ?? "", strings);
      return `Sheet "${sheet.name}" (${String(rows.length)} rows):\n${rows.join("\n")}`;
    })
    .join("\n\n");
}

function odfText(fragment: string): string {
  return decodeEntities(
    fragment
      .replace(/<text:tab\/>/g, "\t")
      .replace(/<text:line-break\/>/g, "\n")
      .replace(/<text:s(?:\s[^>]*)?\/>/g, " ")
      .replace(/<\/text:p>/g, "\n")
      .replace(/<[^>]*>/g, ""),
  ).trim();
}

function repeated(tag: string, name: string): number {
  const value = Number.parseInt(attribute(tag, name) ?? "1", 10);
  return Number.isFinite(value) && value > 0 ? value : 1;
}

export function odsText(bytes: Uint8Array): string {
  const { files } = openZip(bytes, (name) => name === "content.xml");
  const content = xml(files, "content.xml");
  if (content === undefined) throw new ZipReadError("the spreadsheet has no content.xml");
  const sheets: string[] = [];
  for (const table of content.matchAll(/<table:table\b([^>]*)>([\s\S]*?)<\/table:table>/g)) {
    const name =
      attribute(`<t${table[1] ?? ""}>`, "table:name") ?? `Sheet ${String(sheets.length + 1)}`;
    const rows: string[] = [];
    for (const row of (table[2] ?? "").matchAll(
      /<table:table-row\b[^>]*?(?:\/>|>([\s\S]*?)<\/table:table-row>)/g,
    )) {
      if (rows.length >= ZIP_LIMITS.sheetRows) break;
      const cells: string[] = [];
      for (const cell of (row[1] ?? "").matchAll(
        /<table:(?:covered-)?table-cell\b([^>]*?)(?:\/>|>([\s\S]*?)<\/table:(?:covered-)?table-cell>)/g,
      )) {
        const tag = `<c${cell[1] ?? ""}>`;
        const text = odfText(cell[2] ?? "") || (attribute(tag, "office:value") ?? "");
        const count = Math.min(repeated(tag, "table:number-columns-repeated"), 64);
        for (let index = 0; index < count && cells.length < 256; index += 1)
          cells.push(csvCell(text));
      }
      while (cells.length > 0 && cells.at(-1) === "") cells.pop();
      if (cells.length > 0) rows.push(cells.join(","));
    }
    sheets.push(`Sheet "${name}" (${String(rows.length)} rows):\n${rows.join("\n")}`);
  }
  if (sheets.length === 0) throw new ZipReadError("the spreadsheet has no sheets");
  return sheets.join("\n\n");
}

export function odfDocumentText(bytes: Uint8Array): string {
  const { files } = openZip(bytes, (name) => name === "content.xml");
  const content = xml(files, "content.xml");
  if (content === undefined) throw new ZipReadError("the document has no content.xml");
  const body = /<office:body>([\s\S]*)<\/office:body>/.exec(content)?.[1] ?? content;
  return tidy(odfText(body.replace(/<\/text:h>/g, "\n")));
}

const TEXT_ENTRY =
  /\.(txt|md|markdown|csv|tsv|json|jsonl|xml|html?|css|scss|js|jsx|mjs|cjs|ts|tsx|py|rb|go|rs|java|kt|swift|c|h|cpp|hpp|cs|php|sh|ya?ml|toml|ini|cfg|conf|sql|svg|log|env\.example|gitignore)$/i;

export function zipText(bytes: Uint8Array, limit: number): { text: string; listing: ZipListing } {
  const { files, listing } = openZip(
    bytes,
    (name) => TEXT_ENTRY.test(name) && !name.startsWith("__MACOSX/"),
    ZIP_LIMITS.textEntryBytes,
  );
  const header = [
    `Archive with ${String(listing.total)} entries${listing.total > listing.names.length ? ` (first ${String(listing.names.length)} listed)` : ""}:`,
    ...listing.names.map((name) => `- ${name}`),
  ].join("\n");
  const parts = [header];
  let used = header.length;
  for (const name of Object.keys(files).sort()) {
    if (used >= limit) break;
    const entry = files[name];
    if (entry === undefined) continue;
    const text = decodeText(entry);
    if (text === null || text.trim() === "") continue;
    const block = `\n\n--- ${name} ---\n${text.trim()}`;
    parts.push(block);
    used += block.length;
  }
  return { text: parts.join(""), listing };
}

export type ZipFlavour = "docx" | "xlsx" | "pptx" | "ods" | "odt" | "odp" | "zip";

export function zipFlavour(bytes: Uint8Array): ZipFlavour {
  const seen = { word: false, excel: false, slides: false };
  let mimetype: string;
  try {
    const files = unzipSync(bytes, {
      filter: (file: UnzipFileInfo) => {
        if (file.name === "word/document.xml") seen.word = true;
        if (file.name === "xl/workbook.xml") seen.excel = true;
        if (file.name === "ppt/presentation.xml") seen.slides = true;
        return file.name === "mimetype" && file.originalSize <= 256;
      },
    });
    mimetype = files.mimetype === undefined ? "" : strFromU8(files.mimetype).trim();
  } catch {
    throw new ZipReadError("the archive is damaged or uses an unsupported compression");
  }
  if (mimetype === "application/vnd.oasis.opendocument.spreadsheet") return "ods";
  if (mimetype === "application/vnd.oasis.opendocument.text") return "odt";
  if (mimetype === "application/vnd.oasis.opendocument.presentation") return "odp";
  if (seen.word) return "docx";
  if (seen.excel) return "xlsx";
  if (seen.slides) return "pptx";
  return "zip";
}

export function odpText(bytes: Uint8Array): string {
  const { files } = openZip(bytes, (name) => name === "content.xml");
  const content = xml(files, "content.xml");
  if (content === undefined) throw new ZipReadError("the presentation has no content.xml");
  const pages = [...content.matchAll(/<draw:page\b[^>]*>([\s\S]*?)<\/draw:page>/g)];
  return pages
    .map((page, index) => `Slide ${String(index + 1)}:\n${tidy(odfText(page[1] ?? ""))}`)
    .join("\n\n");
}
