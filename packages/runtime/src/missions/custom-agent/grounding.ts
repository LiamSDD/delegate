export interface GroundingSource {
  text: string;
}

export type GroundingFormat = "text" | "json";

export interface GroundingInput {
  reply: string;
  passages: readonly GroundingSource[];
  evidence: readonly string[];
  operands?: readonly string[];
  strict: boolean;
  format?: GroundingFormat;
}

export interface GroundingResult {
  text: string;
  removed: string[];
  remapped: number;
  computed: string[];
  unverified: string[];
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

const DERIVATION_LIMIT = 64;

function numericValue(token: string): number | null {
  if (token.includes(":")) return null;
  const value = Number(token);
  return Number.isFinite(value) ? value : null;
}

function sameValue(a: number, b: number): boolean {
  return Math.abs(a - b) < 0.005;
}

function valuesOf(tokens: Iterable<string>): number[] {
  const values: number[] = [];
  for (const token of tokens) {
    const value = numericValue(token);
    if (value !== null && !values.some((known) => sameValue(known, value))) values.push(value);
    if (values.length >= DERIVATION_LIMIT) break;
  }
  return values;
}

function pairwiseProducts(ordered: readonly number[]): number {
  let total = 0;
  for (let index = 0; index + 1 < ordered.length; index += 2)
    total += (ordered[index] ?? 0) * (ordered[index + 1] ?? 0);
  return total;
}

export function derivable(
  token: string,
  operands: readonly number[],
  base: readonly number[],
  ordered: readonly number[],
): boolean {
  const target = numericValue(token);
  if (target === null || operands.length === 0) return false;
  const matches = (value: number) => Number.isFinite(value) && sameValue(value, target);
  if (matches(operands.reduce((sum, value) => sum + value, 0))) return true;
  if (ordered.length >= 4 && ordered.length % 2 === 0 && matches(pairwiseProducts(ordered)))
    return true;
  for (const a of operands)
    for (const b of operands)
      if (matches(a + b) || matches(a - b) || matches(a * b) || (b !== 0 && matches(a / b)))
        return true;
  for (const a of operands)
    for (const b of base) if (matches(a * b) || (b !== 0 && matches(a / b))) return true;
  return false;
}

const JSON_FENCE = /^```(?:json)?\s*\n([\s\S]*?)\n```$/;

function jsonBody(reply: string): unknown {
  const trimmed = reply.trim();
  const fenced = JSON_FENCE.exec(trimmed);
  const candidate = fenced?.[1] ?? trimmed;
  if (!candidate.startsWith("{") && !candidate.startsWith("[")) return undefined;
  try {
    return JSON.parse(candidate) as unknown;
  } catch {
    return undefined;
  }
}

function leafNumbers(value: unknown, path: string, out: { path: string; token: string }[]): void {
  if (out.length >= 200) return;
  if (typeof value === "number") out.push({ path, token: normalizeNumber(String(value)) });
  else if (typeof value === "string")
    for (const token of numbersIn(value)) out.push({ path, token });
  else if (Array.isArray(value))
    value.forEach((item, index) => {
      leafNumbers(item, `${path}[${String(index)}]`, out);
    });
  else if (typeof value === "object" && value !== null)
    for (const [key, item] of Object.entries(value))
      leafNumbers(item, path === "" ? key : `${path}.${key}`, out);
}

function groundStructured(input: GroundingInput, parsed: unknown): GroundingResult {
  const known = numberSet([...input.evidence, ...input.passages.map((p) => p.text)]);
  const base = valuesOf(known);
  const ordered = (input.operands ?? []).flatMap((text) =>
    numbersIn(text).flatMap((token) => {
      const value = numericValue(token);
      return value === null ? [] : [value];
    }),
  );
  const operands = valuesOf((input.operands ?? []).flatMap((text) => numbersIn(text)));
  const leaves: { path: string; token: string }[] = [];
  leafNumbers(parsed, "", leaves);
  const computed: string[] = [];
  const unverified: string[] = [];
  for (const leaf of leaves) {
    if (known.has(leaf.token)) continue;
    const label = `${leaf.path === "" ? "value" : leaf.path}: ${leaf.token}`;
    if (derivable(leaf.token, operands, base, ordered)) computed.push(label);
    else unverified.push(label);
  }
  return { text: input.reply, removed: [], remapped: 0, computed, unverified };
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
  const parsed = jsonBody(input.reply);
  if (parsed !== undefined) return groundStructured(input, parsed);
  if (input.format === "json")
    return { text: input.reply, removed: [], remapped: 0, computed: [], unverified: [] };
  const passageNumbers = input.passages.map((passage) => numberSet([passage.text]));
  const evidenceNumbers = numberSet([...input.evidence, ...input.passages.map((p) => p.text)]);
  const base = valuesOf(evidenceNumbers);
  const ordered = (input.operands ?? []).flatMap((text) =>
    numbersIn(text).flatMap((token) => {
      const value = numericValue(token);
      return value === null ? [] : [value];
    }),
  );
  const operandTokens = new Set((input.operands ?? []).flatMap((text) => numbersIn(text)));
  const removed: string[] = [];
  const computed: string[] = [];
  let remapped = 0;
  const supported = (value: string) => evidenceNumbers.has(value) || operandTokens.has(value);
  const computedFrom = (numbers: readonly string[]): boolean => {
    const operands = valuesOf(operandTokens);
    return numbers.every((value) => supported(value) || derivable(value, operands, base, ordered));
  };
  const accept = (numbers: readonly string[]) => {
    for (const value of numbers) operandTokens.add(value);
  };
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
          if (operandTokens.size > 0) accept(numbers);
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
        if (computedFrom(numbers)) {
          computed.push(sentence.trim());
          accept(numbers);
          return [sentence];
        }
        removed.push(sentence.trim());
        return [];
      }
      if (!input.strict || numbers.every(supported)) {
        if (operandTokens.size > 0) accept(numbers);
        return [sentence];
      }
      if (computedFrom(numbers)) {
        computed.push(sentence.trim());
        accept(numbers);
        return [sentence];
      }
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
  return { text, removed, remapped, computed, unverified: [] };
}
