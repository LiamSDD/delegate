import { extractPage, pageSourceText } from "@delegate/runtime/server";

export const KNOWLEDGE_FILE_MAX_BYTES = 5 * 1024 * 1024;
export const KNOWLEDGE_TEXT_MAX_CHARS = 400_000;

export type ExtractedText =
  { ok: true; text: string; mediaType: string; truncated: boolean } | { ok: false; reason: string };

const TEXT_TYPES: Record<string, string> = {
  txt: "text/plain",
  text: "text/plain",
  md: "text/markdown",
  markdown: "text/markdown",
  csv: "text/csv",
  tsv: "text/tab-separated-values",
  json: "application/json",
  yaml: "application/yaml",
  yml: "application/yaml",
  xml: "application/xml",
  log: "text/plain",
};

const HTML_TYPES = new Set(["html", "htm", "xhtml"]);

function extensionOf(name: string): string {
  const match = /\.([a-z0-9]{1,10})$/i.exec(name.trim());
  return match?.[1]?.toLowerCase() ?? "";
}

function cleaned(text: string): { text: string; truncated: boolean } {
  const normalised = text
    .replace(/\r\n?/g, "\n")
    .replaceAll("\u0000", "")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return {
    text: normalised.slice(0, KNOWLEDGE_TEXT_MAX_CHARS),
    truncated: normalised.length > KNOWLEDGE_TEXT_MAX_CHARS,
  };
}

function decodeUtf8(bytes: Uint8Array): string | null {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

function result(text: string, mediaType: string): ExtractedText {
  const { text: kept, truncated } = cleaned(text);
  if (kept === "") return { ok: false, reason: "No readable text was found in this file." };
  return { ok: true, text: kept, mediaType, truncated };
}

async function pdfText(bytes: Uint8Array): Promise<string> {
  const { extractText, getDocumentProxy } = await import("unpdf");
  const pdf = await getDocumentProxy(new Uint8Array(bytes));
  const { text } = await extractText(pdf, { mergePages: true });
  return text;
}

async function docxText(bytes: Uint8Array): Promise<string> {
  const mammoth = await import("mammoth");
  const extracted = await mammoth.extractRawText({ buffer: Buffer.from(bytes) });
  return extracted.value;
}

export function htmlText(html: string, url: string): { text: string; title: string } {
  const page = extractPage(html, url);
  return { text: pageSourceText(page), title: page.title };
}

export async function extractFileText(file: {
  name: string;
  type: string;
  bytes: Uint8Array;
}): Promise<ExtractedText> {
  if (file.bytes.byteLength === 0) return { ok: false, reason: "The file is empty." };
  if (file.bytes.byteLength > KNOWLEDGE_FILE_MAX_BYTES)
    return { ok: false, reason: "Files can be at most 5 MB." };
  const extension = extensionOf(file.name);
  const type = file.type.toLowerCase().split(";")[0]?.trim() ?? "";
  try {
    if (extension === "pdf" || type === "application/pdf")
      return result(await pdfText(file.bytes), "application/pdf");
    if (
      extension === "docx" ||
      type === "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
    )
      return result(
        await docxText(file.bytes),
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      );
  } catch {
    return { ok: false, reason: "The file could not be read. It may be damaged or protected." };
  }
  if (extension === "doc")
    return { ok: false, reason: "Old .doc files are not supported. Save it as .docx or PDF." };
  const decoded = decodeUtf8(file.bytes);
  if (decoded === null)
    return {
      ok: false,
      reason:
        "This file type is not supported. Upload text, Markdown, CSV, JSON, HTML, PDF or DOCX.",
    };
  if (HTML_TYPES.has(extension) || type === "text/html")
    return result(htmlText(decoded, "https://upload.invalid/").text, "text/html");
  const mediaType = TEXT_TYPES[extension] ?? (type.startsWith("text/") ? type : "text/plain");
  return result(decoded, mediaType);
}
