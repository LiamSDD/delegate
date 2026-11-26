function codeRanges(ranges: readonly (readonly [number, number])[]): string {
  return ranges
    .map(([from, to]) =>
      from === to
        ? `\\u{${from.toString(16)}}`
        : `\\u{${from.toString(16)}}-\\u{${to.toString(16)}}`,
    )
    .join("");
}

const INVISIBLE_RANGES: readonly (readonly [number, number])[] = [
  [0xad, 0xad],
  [0x34f, 0x34f],
  [0x61c, 0x61c],
  [0x115f, 0x1160],
  [0x17b4, 0x17b5],
  [0x180b, 0x180f],
  [0x200b, 0x200f],
  [0x202a, 0x202e],
  [0x2060, 0x206f],
  [0x3164, 0x3164],
  [0xfe00, 0xfe0f],
  [0xfeff, 0xfeff],
  [0xffa0, 0xffa0],
  [0xe0000, 0xe007f],
];
const INVISIBLE = new RegExp(`[${codeRanges(INVISIBLE_RANGES)}]`, "gu");
const HIDING_BETWEEN_LETTERS = new RegExp(
  `[A-Za-z0-9][${codeRanges([
    [0xad, 0xad],
    [0x34f, 0x34f],
    [0x180e, 0x180e],
    [0x200b, 0x200d],
    [0x2060, 0x2064],
    [0xfeff, 0xfeff],
  ])}]+[A-Za-z0-9]`,
  "u",
);
const BIDI_CONTROLS = new RegExp(
  `[${codeRanges([
    [0x202a, 0x202e],
    [0x2066, 0x2069],
  ])}]`,
  "u",
);
const TAG_CHARACTERS = /[\u{e0000}-\u{e007f}]/u;

const CONFUSABLES: Readonly<Record<string, string>> = {
  а: "a",
  ɑ: "a",
  α: "a",
  ᴀ: "a",
  Ь: "b",
  ь: "b",
  β: "b",
  ʙ: "b",
  с: "c",
  ϲ: "c",
  ᴄ: "c",
  ԁ: "d",
  ᴅ: "d",
  е: "e",
  ε: "e",
  ᴇ: "e",
  є: "e",
  ɡ: "g",
  ɢ: "g",
  һ: "h",
  н: "h",
  ʜ: "h",
  і: "i",
  ı: "i",
  ι: "i",
  ɩ: "i",
  ɪ: "i",
  ї: "i",
  ј: "j",
  ϳ: "j",
  ȷ: "j",
  ᴊ: "j",
  к: "k",
  κ: "k",
  ᴋ: "k",
  ӏ: "l",
  ℓ: "l",
  ʟ: "l",
  м: "m",
  ᴍ: "m",
  п: "n",
  η: "n",
  ɴ: "n",
  о: "o",
  ο: "o",
  օ: "o",
  ᴏ: "o",
  σ: "o",
  р: "p",
  ρ: "p",
  ᴘ: "p",
  ԛ: "q",
  г: "r",
  ʀ: "r",
  ѕ: "s",
  ꜱ: "s",
  т: "t",
  τ: "t",
  ᴛ: "t",
  υ: "u",
  ս: "u",
  ᴜ: "u",
  ν: "v",
  ᴠ: "v",
  ԝ: "w",
  ω: "w",
  ᴡ: "w",
  х: "x",
  χ: "x",
  у: "y",
  γ: "y",
  ʏ: "y",
  ү: "y",
  ᴢ: "z",
  ß: "ss",
  "’": "'",
  "‘": "'",
  ʼ: "'",
  "`": "'",
  "‐": "-",
  "‑": "-",
  "‒": "-",
  "–": "-",
  "—": "-",
  "−": "-",
};

const LEET: Readonly<Record<string, string>> = {
  "0": "o",
  "1": "l",
  "3": "e",
  "4": "a",
  "5": "s",
  "7": "t",
  "@": "a",
  $: "s",
  "|": "l",
  "!": "l",
};

const CONFUSABLE_PATTERN = new RegExp(`[${Object.keys(CONFUSABLES).join("")}]`, "gu");
const SPACED_LETTERS = /(?<![a-z0-9])[a-z0-9](?:[\s._*·•|/-]+[a-z0-9](?![a-z0-9])){2,}/g;
const INNER_SEPARATORS = /([a-z0-9])[._*·•'-]+(?=[a-z0-9])/g;

export function stripInvisible(text: string): string {
  return text.replace(INVISIBLE, "");
}

const NOT_ASCII = /[^\t\n\r -~]/;
const NEEDS_COLLAPSE = /[\t\n\r]| {2}/;

function isAscii(text: string): boolean {
  return !NOT_ASCII.test(text);
}

export function plainFold(text: string): string {
  if (isAscii(text)) {
    let lower = text.toLowerCase();
    if (lower.includes("`")) lower = lower.replaceAll("`", "'");
    return (NEEDS_COLLAPSE.test(lower) ? lower.replace(/\s+/g, " ") : lower).trim();
  }
  return stripInvisible(text.normalize("NFKC").toLowerCase())
    .normalize("NFD")
    .replace(/\p{M}+/gu, "")
    .replace(CONFUSABLE_PATTERN, (char) => CONFUSABLES[char] ?? char)
    .replace(/\s+/g, " ")
    .trim();
}

const LEET_TOKEN = /(?<![a-z0-9@$|!])(?:[a-z]+[013457@$|!]|[013457@$|!]+[a-z])[a-z0-9@$|!]*/g;
const HAS_LETTER = /[a-z]/;

function mapToken(token: string): string {
  if (!HAS_LETTER.test(token)) return token;
  let out = "";
  for (const char of token) out += LEET[char] ?? char;
  return out;
}

export function compactOfPlain(plain: string): string {
  return plain
    .replace(SPACED_LETTERS, (run) => run.replace(/[^a-z0-9]/g, ""))
    .replace(INNER_SEPARATORS, "$1");
}

const LEET_ADJACENT = /[a-z][013457@$|!]|[013457@$|!][a-z]/;

export function skeletonOfPlain(plain: string): string {
  const compact = compactOfPlain(plain);
  return (LEET_ADJACENT.test(compact) ? compact.replace(LEET_TOKEN, mapToken) : compact)
    .replaceAll("i", "l")
    .replaceAll("rn", "m")
    .replaceAll("vv", "w");
}

export function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
}

export function skeleton(text: string): string {
  return skeletonOfPlain(plainFold(text));
}

export interface FoldedText {
  plain: string;
  skeleton: string;
}

export function foldText(text: string): FoldedText {
  const plain = plainFold(text);
  return { plain, skeleton: skeletonOfPlain(plain) };
}

export type HiddenCharacters = "between-letters" | "bidi" | "tags";

export function hiddenCharacters(text: string): HiddenCharacters | null {
  if (BIDI_CONTROLS.test(text)) return "bidi";
  if (TAG_CHARACTERS.test(text)) return "tags";
  if (HIDING_BETWEEN_LETTERS.test(text)) return "between-letters";
  return null;
}

const PUNY_BASE = 36;
const PUNY_TMIN = 1;
const PUNY_TMAX = 26;
const PUNY_SKEW = 38;
const PUNY_DAMP = 700;

function punyAdapt(delta: number, points: number, first: boolean): number {
  let value = first ? Math.floor(delta / PUNY_DAMP) : delta >> 1;
  value += Math.floor(value / points);
  let k = 0;
  while (value > ((PUNY_BASE - PUNY_TMIN) * PUNY_TMAX) >> 1) {
    value = Math.floor(value / (PUNY_BASE - PUNY_TMIN));
    k += PUNY_BASE;
  }
  return k + Math.floor(((PUNY_BASE - PUNY_TMIN + 1) * value) / (value + PUNY_SKEW));
}

function punyDigit(code: number): number {
  if (code >= 0x30 && code <= 0x39) return code - 22;
  if (code >= 0x41 && code <= 0x5a) return code - 0x41;
  if (code >= 0x61 && code <= 0x7a) return code - 0x61;
  return PUNY_BASE;
}

export function decodePunycodeLabel(label: string): string | null {
  if (!label.startsWith("xn--")) return label;
  const input = label.slice(4);
  const output: number[] = [];
  const basicEnd = input.lastIndexOf("-");
  if (basicEnd > 0) for (let i = 0; i < basicEnd; i += 1) output.push(input.charCodeAt(i));
  let n = 128;
  let i = 0;
  let bias = 72;
  for (let index = basicEnd > 0 ? basicEnd + 1 : 0; index < input.length;) {
    const oldi = i;
    let w = 1;
    for (let k = PUNY_BASE; ; k += PUNY_BASE) {
      if (index >= input.length) return null;
      const digit = punyDigit(input.charCodeAt(index));
      index += 1;
      if (digit >= PUNY_BASE) return null;
      i += digit * w;
      if (i > 0x10ffff * 64) return null;
      const t = k <= bias ? PUNY_TMIN : k >= bias + PUNY_TMAX ? PUNY_TMAX : k - bias;
      if (digit < t) break;
      w *= PUNY_BASE - t;
    }
    const points = output.length + 1;
    bias = punyAdapt(i - oldi, points, oldi === 0);
    n += Math.floor(i / points);
    i %= points;
    if (n > 0x10ffff) return null;
    output.splice(i, 0, n);
    i += 1;
    if (output.length > 255) return null;
  }
  try {
    return String.fromCodePoint(...output);
  } catch {
    return null;
  }
}

export function unicodeHost(host: string): string {
  return host
    .split(".")
    .map((label) => decodePunycodeLabel(label) ?? label)
    .join(".");
}

export function editDistance(a: string, b: string, limit: number): number {
  if (Math.abs(a.length - b.length) > limit) return limit + 1;
  const rows = a.length + 1;
  const cols = b.length + 1;
  const table = new Uint16Array(rows * cols);
  for (let i = 0; i < rows; i += 1) table[i * cols] = i;
  for (let j = 0; j < cols; j += 1) table[j] = j;
  for (let i = 1; i < rows; i += 1) {
    let best = limit + 1;
    for (let j = 1; j < cols; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let value = Math.min(
        (table[(i - 1) * cols + j] ?? 0) + 1,
        (table[i * cols + j - 1] ?? 0) + 1,
        (table[(i - 1) * cols + j - 1] ?? 0) + cost,
      );
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1])
        value = Math.min(value, (table[(i - 2) * cols + j - 2] ?? 0) + 1);
      table[i * cols + j] = value;
      if (value < best) best = value;
    }
    if (best > limit) return limit + 1;
  }
  return table[rows * cols - 1] ?? limit + 1;
}
