const CONFUSABLES: Readonly<Record<string, string>> = {
  а: "a",
  е: "e",
  о: "o",
  р: "p",
  с: "c",
  у: "y",
  х: "x",
  і: "i",
  ї: "i",
  ј: "j",
  ԁ: "d",
  һ: "h",
  ѕ: "s",
  ԛ: "q",
  ԝ: "w",
  ɡ: "g",
  ɩ: "i",
  ı: "i",
  ł: "l",
  ø: "o",
  đ: "d",
  α: "a",
  β: "b",
  ε: "e",
  ι: "i",
  κ: "k",
  ν: "v",
  ο: "o",
  ρ: "p",
  τ: "t",
  υ: "u",
  χ: "x",
  ϲ: "c",
  ꮪ: "s",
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
};

const INVISIBLE_RANGES: readonly (readonly [number, number])[] = [
  [0x00ad, 0x00ad],
  [0x034f, 0x034f],
  [0x061c, 0x061c],
  [0x115f, 0x1160],
  [0x17b4, 0x17b5],
  [0x180e, 0x180e],
  [0x200b, 0x200f],
  [0x202a, 0x202e],
  [0x2060, 0x2064],
  [0x2066, 0x206f],
  [0x3164, 0x3164],
  [0xfe00, 0xfe0f],
  [0xfeff, 0xfeff],
  [0xffa0, 0xffa0],
  [0xe0000, 0xe007f],
];

const hex = (code: number) => `\\u{${code.toString(16)}}`;

export const INVISIBLE_CHARACTERS = new RegExp(
  `[${INVISIBLE_RANGES.map(([from, to]) => (from === to ? hex(from) : `${hex(from)}-${hex(to)}`)).join("")}]`,
  "u",
);
const INVISIBLE_GLOBAL = new RegExp(INVISIBLE_CHARACTERS.source, "gu");

function mapCharacters(input: string, table: Readonly<Record<string, string>>): string {
  let out = "";
  for (const char of input) out += table[char] ?? char;
  return out;
}

function joinSpelledOut(input: string): string {
  return input.replace(/\b(?:[a-z0-9] ){2,}[a-z0-9]\b/g, (run) => run.replace(/ /g, ""));
}

export function foldText(input: string): string {
  const stripped = input
    .normalize("NFKC")
    .replace(INVISIBLE_GLOBAL, "")
    .normalize("NFKD")
    .replace(/\p{M}+/gu, "")
    .toLowerCase();
  const latin = mapCharacters(stripped, CONFUSABLES);
  return joinSpelledOut(latin.replace(/[^a-z0-9@$|]+/g, " ").trim());
}

export function foldLeet(input: string): string {
  return foldText(mapCharacters(foldText(input), LEET));
}

export function foldHost(host: string): string {
  return mapCharacters(
    mapCharacters(host.normalize("NFKC").toLowerCase().replace(INVISIBLE_GLOBAL, ""), CONFUSABLES),
    LEET,
  ).replace(/[^a-z.]/g, "");
}
