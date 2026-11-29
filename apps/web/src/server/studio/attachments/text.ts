const NAMED_ENTITIES: Readonly<Record<string, string>> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  copy: "©",
  reg: "®",
  trade: "™",
  hellip: "…",
  mdash: "—",
  ndash: "–",
  rsquo: "’",
  lsquo: "‘",
  rdquo: "”",
  ldquo: "“",
  euro: "€",
  pound: "£",
};

export function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]{1,6}|#[0-9]{1,7}|[a-z]{2,8});/gi, (match, body: string) => {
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

export function tidy(text: string): string {
  return text
    .replace(/\r\n?/g, "\n")
    .replace(/[^\S\n]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

const BLOCK_TAGS =
  /<\/?(?:p|div|section|article|header|footer|main|nav|aside|h[1-6]|li|ul|ol|tr|table|br|hr|blockquote|pre|dt|dd|figcaption|title)\b[^>]*>/gi;

export function htmlToText(html: string): string {
  const withoutCode = html
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(script|style|noscript|template|svg|iframe|object)\b[\s\S]*?<\/\1\s*>/gi, " ")
    .replace(/<(td|th)\b[^>]*>/gi, " | ")
    .replace(BLOCK_TAGS, "\n")
    .replace(/<[^>]*>/g, " ");
  return tidy(decodeEntities(withoutCode));
}

export function xmlToText(xml: string): string {
  const stripped = xml
    .replace(/<\?[\s\S]*?\?>/g, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, (_match, data: string) => data)
    .replace(/<!DOCTYPE[\s\S]*?>/gi, " ")
    .replace(/<\/[^>]+>/g, "\n")
    .replace(/<[^>]*>/g, " ");
  return tidy(decodeEntities(stripped));
}

export function decodeText(bytes: Uint8Array): string | null {
  if (bytes.byteLength >= 2) {
    const [a, b] = [bytes[0], bytes[1]];
    if (a === 0xff && b === 0xfe) return new TextDecoder("utf-16le").decode(bytes.subarray(2));
    if (a === 0xfe && b === 0xff) return new TextDecoder("utf-16be").decode(bytes.subarray(2));
  }
  const sample = bytes.subarray(0, Math.min(bytes.byteLength, 65_536));
  if (sample.includes(0)) return null;
  try {
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: false }).decode(bytes);
  } catch {
    const latin = new TextDecoder("windows-1252").decode(bytes);
    const controls = latin.slice(0, 65_536).replace(/[\t\n\r\x20-\x7e\u00a0-\uffff]/g, "").length;
    return controls / Math.max(1, Math.min(latin.length, 65_536)) < 0.01 ? latin : null;
  }
}

const MIN_RUN = 6;

export function printableStrings(bytes: Uint8Array, limit: number): string {
  const runs: string[] = [];
  let used = 0;
  let current = "";
  const flush = () => {
    if (current.trim().length >= MIN_RUN) {
      runs.push(current.trim());
      used += current.length + 1;
    }
    current = "";
  };
  for (let index = 0; index < bytes.length && used < limit; index += 1) {
    const byte = bytes[index] ?? 0;
    if (byte >= 0x20 && byte <= 0x7e) current += String.fromCharCode(byte);
    else flush();
  }
  flush();
  const wide: string[] = [];
  current = "";
  for (let index = 0; index + 1 < bytes.length && used < limit; index += 2) {
    const low = bytes[index] ?? 0;
    const high = bytes[index + 1] ?? 0;
    if (high === 0 && low >= 0x20 && low <= 0x7e) current += String.fromCharCode(low);
    else {
      if (current.trim().length >= MIN_RUN) {
        wide.push(current.trim());
        used += current.length + 1;
      }
      current = "";
    }
  }
  if (current.trim().length >= MIN_RUN) wide.push(current.trim());
  return [...runs, ...wide].join("\n").slice(0, limit);
}
