export interface GroundingSource {
  text: string;
}

export interface GroundingInput {
  reply: string;
  passages: readonly GroundingSource[];
  evidence: readonly string[];
  strict: boolean;
}

export interface GroundingResult {
  text: string;
  removed: string[];
  remapped: number;
}

export const GROUNDING_COPY = {
  leftOut: "I left out details I could not find in my knowledge.",
  nothing: "I don't have that information in my knowledge yet.",
} as const;

const REFERENCE_LINE = /^\s*\[\d{1,2}\]\s*[^\s[].*$/;
const MARKER = /\s?\[(\d{1,2}(?:\s*,\s*\d{1,2})*)\]/g;
const NUMBER = /[+]?\d+(?:[.,:]\d+)*/g;
const LIST_INDEX = /^\s*\d{1,2}[.)]\s+/;

function normalizeNumber(token: string): string {
  const bare = token.replace(/^\+/, "");
  if (bare.includes(":"))
    return bare
      .split(":")
      .map((part) => String(Number(part)))
      .join(":");
  const decimal = bare.replace(",", ".");
  const value = Number(decimal);
  return Number.isFinite(value) ? String(value) : decimal;
}

export function numbersIn(text: string): string[] {
  const withoutMarkers = text.replace(MARKER, " ").replace(LIST_INDEX, " ");
  return [...withoutMarkers.matchAll(NUMBER)].map((match) => normalizeNumber(match[0]));
}

function numberSet(texts: readonly string[]): Set<string> {
  const set = new Set<string>();
  for (const text of texts) for (const value of numbersIn(text)) set.add(value);
  return set;
}

function markersIn(sentence: string): number[] {
  const found: number[] = [];
  for (const match of sentence.matchAll(MARKER))
    for (const part of (match[1] ?? "").split(",")) {
      const index = Number(part.trim());
      if (Number.isInteger(index) && !found.includes(index)) found.push(index);
    }
  return found;
}

function sentencesOf(line: string): string[] {
  return line.split(/(?<=[.!?])\s+(?=\S)/).filter((part) => part.trim() !== "");
}

export function groundReply(input: GroundingInput): GroundingResult {
  const passageNumbers = input.passages.map((passage) => numberSet([passage.text]));
  const evidenceNumbers = numberSet([...input.evidence, ...input.passages.map((p) => p.text)]);
  const removed: string[] = [];
  let remapped = 0;
  const lines = input.reply.split("\n").filter((line) => !REFERENCE_LINE.test(line));
  const kept = lines.map((line) => {
    const sentences = sentencesOf(line).flatMap((sentence) => {
      const cited = markersIn(sentence);
      const numbers = numbersIn(sentence);
      const supportedBy = (index: number) => {
        const known = passageNumbers[index - 1];
        return known !== undefined && numbers.every((value) => known.has(value));
      };
      const valid = cited.filter((index) => index >= 1 && index <= input.passages.length);
      if (cited.length > 0) {
        if (numbers.length === 0 || valid.some(supportedBy)) {
          const strip = sentence.replace(MARKER, (marker, list: string) => {
            const ok = list
              .split(",")
              .map((part) => Number(part.trim()))
              .filter((index) => valid.includes(index));
            return ok.length === 0 ? "" : marker;
          });
          return [strip];
        }
        const home = passageNumbers.findIndex((known) =>
          numbers.every((value) => known.has(value)),
        );
        if (home >= 0) {
          remapped += 1;
          return [
            sentence.replace(MARKER, "").replace(/(\s*)([.!?]?)\s*$/, ` [${String(home + 1)}]$2`),
          ];
        }
        if (numbers.every((value) => evidenceNumbers.has(value))) {
          remapped += 1;
          return [sentence.replace(MARKER, "")];
        }
        removed.push(sentence.trim());
        return [];
      }
      if (!input.strict || numbers.every((value) => evidenceNumbers.has(value))) return [sentence];
      removed.push(sentence.trim());
      return [];
    });
    return sentences.join(" ");
  });
  let text = kept
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  const substantive = text.replace(/^[—–-]\s*\S.*$/gm, "").trim();
  if (removed.length > 0)
    text = substantive === "" ? GROUNDING_COPY.nothing : `${text}\n\n${GROUNDING_COPY.leftOut}`;
  return { text, removed, remapped };
}
