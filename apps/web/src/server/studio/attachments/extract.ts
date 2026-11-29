import {
  ATTACHMENT_LIMITS,
  AttachmentSchema,
  type Attachment,
  type AttachmentImageMediaType,
  type AttachmentKind,
  type AttachmentStatus,
} from "@delegate/studio";
import { sha256Hex } from "@delegate/studio/node";

import {
  ZipReadError,
  docxText,
  odfDocumentText,
  odpText,
  odsText,
  pptxText,
  xlsxText,
  zipFlavour,
  zipText,
} from "./office";
import { decodeText, htmlToText, printableStrings, tidy, xmlToText } from "./text";

export interface AttachmentUpload {
  name: string;
  bytes: Uint8Array;
  declaredType: string;
}

export interface VisionSupport {
  available: boolean;
  hint: string;
}

export type AttachmentRefusal = "empty" | "too_large" | "executable";

export type Extraction =
  | {
      ok: true;
      attachment: Attachment;
      text?: string;
      image?: { mediaType: AttachmentImageMediaType; bytes: Uint8Array };
    }
  | { ok: false; refusal: AttachmentRefusal; message: string };

export const EXTRACT_COPY = {
  empty: "The file is empty.",
  tooLarge: "Files can be up to 10 MB each.",
  executable: "Programs, installers and app packages are not accepted.",
  pdfLocked: "the PDF is password-protected",
  pdfDamaged: "the PDF could not be opened",
  pdfNoText: "the PDF has no text layer (a scan or images only)",
  timeout: "reading took too long",
  noText: "no readable text was found",
  imageTooLarge: "Images up to 5 MB can be shown to a model; this one was received but not sent.",
  svgAsText: "SVG is read as text: models only look at PNG, JPEG, WebP and GIF images.",
  legacyOffice: "Old binary Office format: only its printable text was read.",
  stringsOnly: "Only the printable text in this file was read.",
  metadataOnly: "Studio can't open this format; the model is told its name, size and type only.",
  archiveOther:
    "Only ZIP archives are opened; the model is told this file's name, size and type only.",
} as const;

const PDF_TIMEOUT_MS = 20_000;

const EXECUTABLE_EXTENSIONS = new Set([
  "exe",
  "dll",
  "msi",
  "msp",
  "scr",
  "com",
  "sys",
  "cpl",
  "ocx",
  "drv",
  "app",
  "dmg",
  "pkg",
  "mpkg",
  "apk",
  "aab",
  "xapk",
  "ipa",
  "deb",
  "rpm",
  "appimage",
  "snap",
  "flatpak",
  "jar",
  "war",
  "class",
  "so",
  "dylib",
  "elf",
  "wasm",
  "xpi",
  "crx",
  "msix",
  "appx",
]);

const TEXT_FORMATS: Readonly<Record<string, { format: string; mediaType: string }>> = {
  txt: { format: "Text", mediaType: "text/plain" },
  text: { format: "Text", mediaType: "text/plain" },
  log: { format: "Log", mediaType: "text/plain" },
  md: { format: "Markdown", mediaType: "text/markdown" },
  markdown: { format: "Markdown", mediaType: "text/markdown" },
  mdx: { format: "MDX", mediaType: "text/markdown" },
  rst: { format: "reST", mediaType: "text/x-rst" },
  json: { format: "JSON", mediaType: "application/json" },
  jsonl: { format: "JSONL", mediaType: "application/jsonl" },
  csv: { format: "CSV", mediaType: "text/csv" },
  tsv: { format: "TSV", mediaType: "text/tab-separated-values" },
  html: { format: "HTML", mediaType: "text/html" },
  htm: { format: "HTML", mediaType: "text/html" },
  xml: { format: "XML", mediaType: "application/xml" },
  svg: { format: "SVG", mediaType: "image/svg+xml" },
  yaml: { format: "YAML", mediaType: "application/yaml" },
  yml: { format: "YAML", mediaType: "application/yaml" },
  toml: { format: "TOML", mediaType: "application/toml" },
  ini: { format: "INI", mediaType: "text/plain" },
  rtf: { format: "RTF", mediaType: "application/rtf" },
  ics: { format: "Calendar", mediaType: "text/calendar" },
  vcf: { format: "vCard", mediaType: "text/vcard" },
};

const CODE_EXTENSIONS = new Set([
  "js",
  "jsx",
  "mjs",
  "cjs",
  "ts",
  "tsx",
  "py",
  "rb",
  "go",
  "rs",
  "java",
  "kt",
  "swift",
  "c",
  "h",
  "cpp",
  "hpp",
  "cs",
  "php",
  "css",
  "scss",
  "less",
  "sql",
  "sh",
  "bash",
  "zsh",
  "ps1",
  "bat",
  "cmd",
  "lua",
  "r",
  "dart",
  "vue",
  "svelte",
  "astro",
  "graphql",
  "proto",
  "tf",
]);

export function cleanName(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? "";
  const cleaned = base
    .replace(/[\p{Cc}\p{Cf}]/gu, "")
    .replace(/\s+/g, " ")
    .trim();
  return (cleaned === "" ? "file" : cleaned).slice(0, ATTACHMENT_LIMITS.nameChars);
}

function extensionOf(name: string): string {
  const match = /\.([a-z0-9]{1,10})$/i.exec(name);
  return match?.[1]?.toLowerCase() ?? "";
}

function startsWith(bytes: Uint8Array, signature: readonly number[], offset = 0): boolean {
  return signature.every((byte, index) => bytes[offset + index] === byte);
}

function ascii(bytes: Uint8Array, start: number, length: number): string {
  return String.fromCharCode(...bytes.subarray(start, start + length));
}

export type Sniffed =
  | "pdf"
  | "zip"
  | "png"
  | "jpeg"
  | "gif"
  | "webp"
  | "ole"
  | "executable"
  | "compressed"
  | "media"
  | "unknown";

export function sniff(bytes: Uint8Array): Sniffed {
  if (ascii(bytes, 0, 5) === "%PDF-") return "pdf";
  if (startsWith(bytes, [0x50, 0x4b, 0x03, 0x04]) || startsWith(bytes, [0x50, 0x4b, 0x05, 0x06]))
    return "zip";
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "png";
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return "jpeg";
  if (ascii(bytes, 0, 6) === "GIF87a" || ascii(bytes, 0, 6) === "GIF89a") return "gif";
  if (ascii(bytes, 0, 4) === "RIFF" && ascii(bytes, 8, 4) === "WEBP") return "webp";
  if (startsWith(bytes, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])) return "ole";
  if (
    ascii(bytes, 0, 2) === "MZ" ||
    startsWith(bytes, [0x7f, 0x45, 0x4c, 0x46]) ||
    startsWith(bytes, [0xfe, 0xed, 0xfa, 0xce]) ||
    startsWith(bytes, [0xfe, 0xed, 0xfa, 0xcf]) ||
    startsWith(bytes, [0xce, 0xfa, 0xed, 0xfe]) ||
    startsWith(bytes, [0xcf, 0xfa, 0xed, 0xfe]) ||
    startsWith(bytes, [0xca, 0xfe, 0xba, 0xbe]) ||
    startsWith(bytes, [0x00, 0x61, 0x73, 0x6d]) ||
    ascii(bytes, 0, 3) === "dex"
  )
    return "executable";
  if (
    startsWith(bytes, [0x1f, 0x8b]) ||
    startsWith(bytes, [0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c]) ||
    ascii(bytes, 0, 4) === "Rar!" ||
    startsWith(bytes, [0x42, 0x5a, 0x68]) ||
    startsWith(bytes, [0xfd, 0x37, 0x7a, 0x58, 0x5a, 0x00]) ||
    startsWith(bytes, [0x28, 0xb5, 0x2f, 0xfd])
  )
    return "compressed";
  if (
    ascii(bytes, 4, 4) === "ftyp" ||
    ascii(bytes, 0, 3) === "ID3" ||
    ascii(bytes, 0, 4) === "OggS" ||
    ascii(bytes, 0, 4) === "fLaC" ||
    startsWith(bytes, [0x1a, 0x45, 0xdf, 0xa3]) ||
    (ascii(bytes, 0, 4) === "RIFF" && ["WAVE", "AVI "].includes(ascii(bytes, 8, 4)))
  )
    return "media";
  return "unknown";
}

interface Read {
  kind: AttachmentKind;
  format: string;
  mediaType: string;
  status: AttachmentStatus;
  text?: string;
  note?: string;
  image?: { mediaType: AttachmentImageMediaType; bytes: Uint8Array };
}

function capped(text: string): { text: string; truncated: boolean } {
  const clean = text.replaceAll(String.fromCharCode(0), "");
  return clean.length > ATTACHMENT_LIMITS.fileChars
    ? { text: clean.slice(0, ATTACHMENT_LIMITS.fileChars), truncated: true }
    : { text: clean, truncated: false };
}

function unreadable(read: Omit<Read, "status" | "note">, reason: string): Read {
  return { ...read, status: "unreadable", note: `Couldn't read: ${reason}.` };
}

function textual(read: Omit<Read, "status">, text: string): Read {
  return text.trim() === ""
    ? unreadable(read, EXTRACT_COPY.noText)
    : { ...read, status: "read", text: text.trim() };
}

async function readPdf(bytes: Uint8Array): Promise<Read> {
  const base = { kind: "document" as const, format: "PDF", mediaType: "application/pdf" };
  const { extractText, getDocumentProxy } = await import("unpdf");
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<"timeout">((resolve) => {
    timer = setTimeout(() => {
      resolve("timeout");
    }, PDF_TIMEOUT_MS);
  });
  try {
    const work = (async () => {
      const pdf = await getDocumentProxy(new Uint8Array(bytes), {
        useSystemFonts: false,
        disableFontFace: true,
        stopAtErrors: false,
        verbosity: 0,
      });
      try {
        return await extractText(pdf, { mergePages: false });
      } finally {
        await pdf.cleanup();
      }
    })();
    const result = await Promise.race([work, timeout]);
    if (result === "timeout") return unreadable(base, EXTRACT_COPY.timeout);
    const pages = result.text.map((page, index) => `Page ${String(index + 1)}:\n${tidy(page)}`);
    const body = result.text.join("").trim() === "" ? "" : pages.join("\n\n");
    return body === ""
      ? unreadable(base, EXTRACT_COPY.pdfNoText)
      : { ...base, status: "read", text: body };
  } catch (error) {
    const name = error instanceof Error ? error.name : "";
    return unreadable(
      base,
      name === "PasswordException" ? EXTRACT_COPY.pdfLocked : EXTRACT_COPY.pdfDamaged,
    );
  } finally {
    clearTimeout(timer);
  }
}

function readZipFamily(bytes: Uint8Array): Read {
  let flavour: ReturnType<typeof zipFlavour>;
  try {
    flavour = zipFlavour(bytes);
  } catch (error) {
    return unreadable(
      { kind: "archive", format: "ZIP", mediaType: "application/zip" },
      error instanceof ZipReadError ? error.message : EXTRACT_COPY.noText,
    );
  }
  const formats = {
    docx: {
      kind: "document",
      format: "Word",
      mediaType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      read: docxText,
    },
    odt: {
      kind: "document",
      format: "ODT",
      mediaType: "application/vnd.oasis.opendocument.text",
      read: odfDocumentText,
    },
    xlsx: {
      kind: "spreadsheet",
      format: "Excel",
      mediaType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      read: xlsxText,
    },
    ods: {
      kind: "spreadsheet",
      format: "ODS",
      mediaType: "application/vnd.oasis.opendocument.spreadsheet",
      read: odsText,
    },
    pptx: {
      kind: "slides",
      format: "PowerPoint",
      mediaType: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
      read: pptxText,
    },
    odp: {
      kind: "slides",
      format: "ODP",
      mediaType: "application/vnd.oasis.opendocument.presentation",
      read: odpText,
    },
    zip: {
      kind: "archive",
      format: "ZIP",
      mediaType: "application/zip",
      read: (data: Uint8Array) => zipText(data, ATTACHMENT_LIMITS.fileChars).text,
    },
  } as const;
  const chosen = formats[flavour];
  const base = { kind: chosen.kind, format: chosen.format, mediaType: chosen.mediaType };
  try {
    return textual(base, chosen.read(bytes));
  } catch (error) {
    return unreadable(base, error instanceof ZipReadError ? error.message : EXTRACT_COPY.noText);
  }
}

function readImage(
  bytes: Uint8Array,
  mediaType: AttachmentImageMediaType,
  format: string,
  vision: VisionSupport,
): Read {
  const base = { kind: "image" as const, format, mediaType };
  if (bytes.byteLength > ATTACHMENT_LIMITS.imageBytes)
    return { ...base, status: "metadata", note: EXTRACT_COPY.imageTooLarge };
  if (!vision.available) return { ...base, status: "image_unseen", note: vision.hint };
  return { ...base, status: "image", image: { mediaType, bytes } };
}

function readTextFile(bytes: Uint8Array, extension: string, declaredType: string): Read | null {
  const decoded = decodeText(bytes);
  if (decoded === null) return null;
  const known = TEXT_FORMATS[extension];
  const looksSvg =
    extension === "svg" ||
    /^\s*(?:<\?xml[^>]*>\s*)?(?:<!--[\s\S]*?-->\s*)*<svg\b/i.test(decoded.slice(0, 2048));
  if (looksSvg) {
    const base = { kind: "image" as const, format: "SVG", mediaType: "image/svg+xml" };
    const read = textual(base, decoded);
    return read.status === "read" ? { ...read, note: EXTRACT_COPY.svgAsText } : read;
  }
  const html =
    extension === "html" ||
    extension === "htm" ||
    (known === undefined && /^\s*(?:<!doctype html|<html\b)/i.test(decoded.slice(0, 1024)));
  if (html)
    return textual({ kind: "text", format: "HTML", mediaType: "text/html" }, htmlToText(decoded));
  if (extension === "xml" || (known === undefined && /^\s*<\?xml\b/.test(decoded)))
    return textual(
      { kind: "text", format: "XML", mediaType: "application/xml" },
      xmlToText(decoded),
    );
  if (known !== undefined)
    return textual({ kind: "text", format: known.format, mediaType: known.mediaType }, decoded);
  if (CODE_EXTENSIONS.has(extension))
    return textual(
      { kind: "text", format: extension.toUpperCase(), mediaType: "text/plain" },
      decoded,
    );
  const mediaType = /^text\/[a-z0-9.+-]+$/i.test(declaredType)
    ? declaredType.toLowerCase()
    : "text/plain";
  return textual({ kind: "text", format: "Text", mediaType }, decoded);
}

function readOther(bytes: Uint8Array, sniffed: Sniffed, extension: string): Read {
  const format = extension === "" ? "File" : extension.toUpperCase().slice(0, 12);
  if (sniffed === "compressed")
    return {
      kind: "archive",
      format,
      mediaType: "application/octet-stream",
      status: "metadata",
      note: EXTRACT_COPY.archiveOther,
    };
  if (sniffed === "media")
    return {
      kind: "other",
      format,
      mediaType: "application/octet-stream",
      status: "metadata",
      note: EXTRACT_COPY.metadataOnly,
    };
  const strings = printableStrings(bytes, ATTACHMENT_LIMITS.fileChars);
  if (sniffed === "ole") {
    const base = {
      kind: "document" as const,
      format: format === "FILE" ? "Office" : format,
      mediaType: "application/x-ole-storage",
    };
    return strings.length >= 40
      ? { ...base, status: "read", text: strings, note: EXTRACT_COPY.legacyOffice }
      : unreadable(base, EXTRACT_COPY.noText);
  }
  return strings.length >= 200
    ? {
        kind: "other",
        format,
        mediaType: "application/octet-stream",
        status: "read",
        text: strings,
        note: EXTRACT_COPY.stringsOnly,
      }
    : {
        kind: "other",
        format,
        mediaType: "application/octet-stream",
        status: "metadata",
        note: EXTRACT_COPY.metadataOnly,
      };
}

async function readUpload(
  upload: AttachmentUpload,
  vision: VisionSupport,
): Promise<Read | "executable"> {
  const extension = extensionOf(upload.name);
  const sniffed = sniff(upload.bytes);
  if (sniffed === "executable" || EXECUTABLE_EXTENSIONS.has(extension)) return "executable";
  switch (sniffed) {
    case "pdf":
      return readPdf(upload.bytes);
    case "zip":
      return readZipFamily(upload.bytes);
    case "png":
      return readImage(upload.bytes, "image/png", "PNG", vision);
    case "jpeg":
      return readImage(upload.bytes, "image/jpeg", "JPEG", vision);
    case "gif":
      return readImage(upload.bytes, "image/gif", "GIF", vision);
    case "webp":
      return readImage(upload.bytes, "image/webp", "WebP", vision);
    case "unknown":
      return (
        readTextFile(upload.bytes, extension, upload.declaredType) ??
        readOther(upload.bytes, sniffed, extension)
      );
    case "ole":
    case "compressed":
    case "media":
      return readOther(upload.bytes, sniffed, extension);
  }
}

export async function extractAttachment(
  upload: AttachmentUpload,
  vision: VisionSupport,
): Promise<Extraction> {
  if (upload.bytes.byteLength === 0)
    return { ok: false, refusal: "empty", message: EXTRACT_COPY.empty };
  if (upload.bytes.byteLength > ATTACHMENT_LIMITS.fileBytes)
    return { ok: false, refusal: "too_large", message: EXTRACT_COPY.tooLarge };
  const read = await readUpload(upload, vision);
  if (read === "executable")
    return { ok: false, refusal: "executable", message: EXTRACT_COPY.executable };
  const body = read.text === undefined ? undefined : capped(read.text);
  const attachment = AttachmentSchema.parse({
    sha256: sha256Hex(upload.bytes),
    name: cleanName(upload.name),
    mediaType: read.mediaType,
    kind: read.kind,
    format: read.format,
    bytes: upload.bytes.byteLength,
    status: read.status,
    chars: body?.text.length ?? 0,
    truncated: body?.truncated ?? false,
    ...(read.note === undefined ? {} : { note: read.note.slice(0, ATTACHMENT_LIMITS.noteChars) }),
  });
  return {
    ok: true,
    attachment,
    ...(body === undefined ? {} : { text: body.text }),
    ...(read.image === undefined ? {} : { image: read.image }),
  };
}
