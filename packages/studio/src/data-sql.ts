import { z } from "zod";

export const DATA_QUERY_LIMITS = {
  chars: 10_000,
  rows: 200,
  cellChars: 1_000,
  timeoutMs: 4_000,
} as const;

export const DataQueryRequestSchema = z.strictObject({
  sql: z.string().trim().min(1, { error: "Write a query" }).max(DATA_QUERY_LIMITS.chars),
});

export const DataQueryResultSchema = z.strictObject({
  columns: z.array(z.string()),
  rows: z.array(z.array(z.unknown())),
  truncated: z.boolean(),
  durationMs: z.number().int().nonnegative(),
});
export type DataQueryResult = z.infer<typeof DataQueryResultSchema>;

type Token = { start: number } & (
  | { kind: "word"; text: string; quoted: boolean }
  | { kind: "string" }
  | { kind: "number" }
  | { kind: "punct"; text: string }
);

export type SqlCheck = { ok: true; sql: string; tables: string[] } | { ok: false; message: string };

const ALLOWED_FUNCTIONS = new Set([
  "abs",
  "age",
  "array_agg",
  "array_length",
  "array_to_string",
  "avg",
  "bool_and",
  "bool_or",
  "btrim",
  "cardinality",
  "ceil",
  "ceiling",
  "char_length",
  "character_length",
  "coalesce",
  "concat",
  "concat_ws",
  "count",
  "cume_dist",
  "date",
  "date_part",
  "date_trunc",
  "dense_rank",
  "every",
  "exp",
  "first_value",
  "floor",
  "generate_series",
  "greatest",
  "initcap",
  "json_agg",
  "json_build_object",
  "jsonb_agg",
  "jsonb_array_elements",
  "jsonb_array_elements_text",
  "jsonb_array_length",
  "jsonb_build_array",
  "jsonb_build_object",
  "jsonb_extract_path_text",
  "jsonb_object_agg",
  "jsonb_object_keys",
  "jsonb_typeof",
  "lag",
  "last_value",
  "lead",
  "least",
  "left",
  "length",
  "ln",
  "log",
  "lower",
  "ltrim",
  "make_date",
  "max",
  "md5",
  "min",
  "mod",
  "mode",
  "now",
  "nth_value",
  "ntile",
  "nullif",
  "percent_rank",
  "percentile_cont",
  "percentile_disc",
  "position",
  "power",
  "rank",
  "regexp_match",
  "regexp_replace",
  "replace",
  "reverse",
  "right",
  "round",
  "row_number",
  "rtrim",
  "sign",
  "split_part",
  "sqrt",
  "starts_with",
  "stddev",
  "stddev_pop",
  "stddev_samp",
  "string_agg",
  "string_to_array",
  "strpos",
  "substr",
  "substring",
  "sum",
  "to_char",
  "to_date",
  "to_jsonb",
  "to_timestamp",
  "trim",
  "trunc",
  "unnest",
  "upper",
  "var_pop",
  "var_samp",
  "variance",
]);

const KEYWORDS_BEFORE_PAREN = new Set([
  "all",
  "and",
  "any",
  "array",
  "as",
  "between",
  "by",
  "case",
  "cast",
  "distinct",
  "else",
  "except",
  "exists",
  "extract",
  "filter",
  "from",
  "group",
  "having",
  "ilike",
  "in",
  "intersect",
  "is",
  "join",
  "lateral",
  "like",
  "limit",
  "not",
  "offset",
  "on",
  "or",
  "over",
  "partition",
  "row",
  "select",
  "some",
  "then",
  "union",
  "using",
  "values",
  "when",
  "where",
  "with",
  "within",
]);

const CAST_TYPES = new Set([
  "bigint",
  "bool",
  "boolean",
  "char",
  "date",
  "decimal",
  "double",
  "float",
  "float4",
  "float8",
  "int",
  "int2",
  "int4",
  "int8",
  "integer",
  "interval",
  "json",
  "jsonb",
  "numeric",
  "real",
  "smallint",
  "text",
  "time",
  "timestamp",
  "timestamptz",
  "uuid",
  "varchar",
]);

const DENIED_WORDS = new Set([
  "current_catalog",
  "current_role",
  "current_schema",
  "current_user",
  "information_schema",
  "into",
  "operator",
  "session_user",
  "system_user",
  "user",
]);

const REG_TYPES = /^reg[a-z]*$/;

function fail(message: string): SqlCheck {
  return { ok: false, message };
}

function tokenize(source: string): Token[] | string {
  const tokens: Token[] = [];
  let index = 0;
  while (index < source.length) {
    const char = source.charAt(index);
    const next = source.charAt(index + 1);
    if (/\s/.test(char)) {
      index += 1;
      continue;
    }
    if (char === "-" && next === "-") {
      const end = source.indexOf("\n", index);
      index = end === -1 ? source.length : end + 1;
      continue;
    }
    if (char === "/" && next === "*") {
      let depth = 1;
      index += 2;
      while (index < source.length && depth > 0) {
        if (source.startsWith("/*", index)) {
          depth += 1;
          index += 2;
        } else if (source.startsWith("*/", index)) {
          depth -= 1;
          index += 2;
        } else index += 1;
      }
      if (depth > 0) return "A comment is not closed.";
      continue;
    }
    if (char === "'") {
      const start = index;
      index += 1;
      let closed = false;
      while (index < source.length) {
        if (source.charAt(index) === "'") {
          if (source.charAt(index + 1) === "'") index += 2;
          else {
            closed = true;
            index += 1;
            break;
          }
        } else index += 1;
      }
      if (!closed) return "A quoted string is not closed.";
      tokens.push({ kind: "string", start });
      continue;
    }
    if (char === '"') {
      const start = index;
      let text = "";
      index += 1;
      let closed = false;
      while (index < source.length) {
        if (source.charAt(index) === '"') {
          if (source.charAt(index + 1) === '"') {
            text += '"';
            index += 2;
          } else {
            closed = true;
            index += 1;
            break;
          }
        } else {
          text += source.charAt(index);
          index += 1;
        }
      }
      if (!closed) return "A quoted name is not closed.";
      tokens.push({ kind: "word", text, quoted: true, start });
      continue;
    }
    if (char === "$") return "Parameters and dollar quotes ($) are not allowed here.";
    if (char === "\\") return "Backslashes are not allowed outside strings.";
    if (/[A-Za-z_]/.test(char)) {
      const start = index;
      const match = /^[A-Za-z_][A-Za-z0-9_]*/.exec(source.slice(index));
      const text = match?.[0] ?? char;
      index += text.length;
      if (/^[eEuUbBxXnN]$/.test(text) && source.charAt(index) === "'")
        return "Prefixed strings such as E'…' are not allowed here; use a plain '…' string.";
      tokens.push({ kind: "word", text: text.toLowerCase(), quoted: false, start });
      continue;
    }
    if (/[0-9.]/.test(char) && (char !== "." || /[0-9]/.test(next))) {
      const start = index;
      const match = /^(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?/.exec(source.slice(index));
      index += match?.[0].length ?? 1;
      tokens.push({ kind: "number", start });
      continue;
    }
    if (char === ":" && next === ":") {
      tokens.push({ kind: "punct", text: "::", start: index });
      index += 2;
      continue;
    }
    tokens.push({ kind: "punct", text: char, start: index });
    index += 1;
  }
  return tokens;
}

function closingParen(tokens: readonly Token[], open: number): number {
  let depth = 0;
  for (let index = open; index < tokens.length; index += 1) {
    const token = tokens[index];
    if (token?.kind !== "punct") continue;
    if (token.text === "(") depth += 1;
    if (token.text === ")") {
      depth -= 1;
      if (depth === 0) return index;
    }
  }
  return -1;
}

const isPunct = (token: Token | undefined, text: string) =>
  token?.kind === "punct" && token.text === text;
const isWord = (token: Token | undefined, text: string) =>
  token?.kind === "word" && !token.quoted && token.text === text;

export function checkReadOnlySql(source: string, tableNames: readonly string[]): SqlCheck {
  if (source.length > DATA_QUERY_LIMITS.chars)
    return fail(`A query is at most ${String(DATA_QUERY_LIMITS.chars)} characters.`);
  const tokens = tokenize(source);
  if (typeof tokens === "string") return fail(tokens);
  let end = source.length;
  while (isPunct(tokens.at(-1), ";")) end = tokens.pop()?.start ?? end;
  if (tokens.length === 0) return fail("Write a query.");
  const first = tokens[0];
  if (!isWord(first, "select") && !isWord(first, "with"))
    return fail("Only read queries run here: start with SELECT or WITH.");
  const known = new Set(tableNames);
  const referenced = new Set<string>();
  let depth = 0;
  for (const [index, token] of tokens.entries()) {
    const previous = tokens[index - 1];
    const following = tokens[index + 1];
    if (token.kind === "punct") {
      if (token.text === ";") return fail("Run one query at a time, without semicolons in it.");
      if (token.text === "(") depth += 1;
      if (token.text === ")") {
        depth -= 1;
        if (depth < 0) return fail("A closing parenthesis has no opening one.");
      }
      if (token.text === "::") {
        const type = following;
        if (type?.kind !== "word" || !CAST_TYPES.has(type.text))
          return fail(
            `Casts are limited to common types (${[...CAST_TYPES].sort().slice(0, 8).join(", ")}…).`,
          );
      }
      continue;
    }
    if (token.kind !== "word") continue;
    const name = token.text;
    if (!token.quoted && name === "u" && isPunct(following, "&"))
      return fail("Unicode-escaped names are not allowed in a project query.");
    if (name.startsWith("pg_") || DENIED_WORDS.has(name) || REG_TYPES.test(name))
      return fail(`${name} is not available in a project query.`);
    if (known.has(name)) referenced.add(name);
    if (!isPunct(following, "(")) continue;
    if (isPunct(previous, ".")) return fail(`${name}(): call functions without a schema name.`);
    if (!token.quoted && KEYWORDS_BEFORE_PAREN.has(name)) continue;
    if (ALLOWED_FUNCTIONS.has(name)) continue;
    if (isWord(previous, "as")) continue;
    const close = closingParen(tokens, index + 1);
    if (close !== -1 && isWord(tokens[close + 1], "as")) continue;
    return fail(`${name}() is not one of the functions a project query can use.`);
  }
  if (depth !== 0) return fail("An opening parenthesis is not closed.");
  if (referenced.size === 0)
    return fail(
      tableNames.length === 0
        ? "This project has no tables to query yet."
        : `Name at least one of this project's tables: ${tableNames.join(", ")}.`,
    );
  return { ok: true, sql: source.slice(0, end).trim(), tables: [...referenced].sort() };
}
