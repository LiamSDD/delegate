export type ExprValue = string | number | boolean | null;

export interface ExprRow {
  id: string;
  values: Readonly<Record<string, ExprValue>>;
}

export type ExprFailure = "syntax" | "reference" | "type" | "budget";

export type ExprResult = { ok: true; value: ExprValue } | { ok: false; reason: ExprFailure };

export const EXPR_STEP_BUDGET = 20_000;
export const EXPR_MAX_CHARS = 1_000;
export const EXPR_MAX_DEPTH = 32;
export const EXPR_FUNCTIONS = [
  "sum",
  "count",
  "avg",
  "min",
  "max",
  "if",
  "round",
  "days_between",
] as const;

type ExprToken =
  | { t: "num"; v: number }
  | { t: "str"; v: string }
  | { t: "name"; v: string }
  | { t: "op"; v: string }
  | { t: "("; v: "(" }
  | { t: ")"; v: ")" }
  | { t: ","; v: "," };

type ExprNode =
  | { k: "lit"; v: ExprValue }
  | { k: "ref"; name: string }
  | { k: "neg"; arg: ExprNode }
  | { k: "not"; arg: ExprNode }
  | { k: "bin"; op: string; left: ExprNode; right: ExprNode }
  | { k: "call"; fn: string; args: ExprNode[] };

class ExprStop extends Error {
  constructor(readonly reason: ExprFailure) {
    super(reason);
  }
}

function exprStop(reason: ExprFailure): never {
  throw new ExprStop(reason);
}

const EXPR_KEYWORDS: Readonly<Record<string, ExprValue>> = { true: true, false: false, null: null };
const EXPR_WORD_OPS: Readonly<Record<string, string>> = { and: "&&", or: "||", not: "!" };
const EXPR_TWO_CHAR_OPS = ["==", "!=", "<=", ">=", "&&", "||"];
const EXPR_ONE_CHAR_OPS = "+-*/%<>=!";

function exprIsDigit(char: string): boolean {
  return char >= "0" && char <= "9";
}

function exprIsLower(char: string): boolean {
  return char >= "a" && char <= "z";
}

function exprIsNameChar(char: string): boolean {
  return exprIsLower(char) || (char >= "A" && char <= "Z") || exprIsDigit(char);
}

function exprTokenize(source: string, spend: () => void): ExprToken[] {
  const tokens: ExprToken[] = [];
  let at = 0;
  while (at < source.length) {
    spend();
    const char = source.charAt(at);
    if (char === " " || char === "\t" || char === "\n" || char === "\r") {
      at += 1;
      continue;
    }
    if (exprIsDigit(char)) {
      let end = at;
      while (end < source.length && exprIsDigit(source.charAt(end))) end += 1;
      if (source.charAt(end) === "." && exprIsDigit(source.charAt(end + 1))) {
        end += 1;
        while (end < source.length && exprIsDigit(source.charAt(end))) end += 1;
      }
      if (exprIsNameChar(source.charAt(end)) || source.charAt(end) === ".") exprStop("syntax");
      tokens.push({ t: "num", v: Number(source.slice(at, end)) });
      at = end;
      continue;
    }
    if (char === '"' || char === "'") {
      let end = at + 1;
      let text = "";
      for (;;) {
        if (end >= source.length) exprStop("syntax");
        const next = source.charAt(end);
        if (next === char) break;
        if (next === "\\") {
          const escaped = source.charAt(end + 1);
          if (escaped !== "\\" && escaped !== '"' && escaped !== "'") exprStop("syntax");
          text += escaped;
          end += 2;
          continue;
        }
        text += next;
        end += 1;
      }
      tokens.push({ t: "str", v: text });
      at = end + 1;
      continue;
    }
    if (exprIsLower(char)) {
      let end = at;
      while (
        end < source.length &&
        (exprIsNameChar(source.charAt(end)) || source.charAt(end) === "_")
      )
        end += 1;
      const word = source.slice(at, end);
      const op = Object.hasOwn(EXPR_WORD_OPS, word) ? EXPR_WORD_OPS[word] : undefined;
      if (op !== undefined) tokens.push({ t: "op", v: op });
      else tokens.push({ t: "name", v: word });
      at = end;
      continue;
    }
    if (char === "(" || char === ")" || char === ",") {
      tokens.push(
        char === "(" ? { t: "(", v: "(" } : char === ")" ? { t: ")", v: ")" } : { t: ",", v: "," },
      );
      at += 1;
      continue;
    }
    const pair = source.slice(at, at + 2);
    if (EXPR_TWO_CHAR_OPS.includes(pair)) {
      tokens.push({ t: "op", v: pair });
      at += 2;
      continue;
    }
    if (EXPR_ONE_CHAR_OPS.includes(char)) {
      tokens.push({ t: "op", v: char === "=" ? "==" : char });
      at += 1;
      continue;
    }
    exprStop("syntax");
  }
  return tokens;
}

function exprParse(tokens: readonly ExprToken[], spend: () => void): ExprNode {
  let at = 0;
  let depth = 0;
  const peek = (): ExprToken | undefined => tokens[at];
  const isOp = (values: readonly string[]): string | null => {
    const token = peek();
    return token?.t === "op" && values.includes(token.v) ? token.v : null;
  };
  const enter = () => {
    spend();
    depth += 1;
    if (depth > EXPR_MAX_DEPTH) exprStop("budget");
  };
  const leave = () => {
    depth -= 1;
  };

  const binary = (ops: readonly string[], next: () => ExprNode): (() => ExprNode) => {
    return () => {
      enter();
      let left = next();
      for (let op = isOp(ops); op !== null; op = isOp(ops)) {
        at += 1;
        left = { k: "bin", op, left, right: next() };
      }
      leave();
      return left;
    };
  };

  const primary = (): ExprNode => {
    enter();
    const token = peek();
    at += 1;
    let node: ExprNode;
    if (token === undefined) exprStop("syntax");
    if (token.t === "num") node = { k: "lit", v: token.v };
    else if (token.t === "str") node = { k: "lit", v: token.v };
    else if (token.t === "(") {
      node = expression();
      if (peek()?.t !== ")") exprStop("syntax");
      at += 1;
    } else if (token.t === "name") {
      if (token.v.includes("_") && peek()?.t !== "(") exprStop("syntax");
      if (Object.hasOwn(EXPR_KEYWORDS, token.v))
        node = { k: "lit", v: EXPR_KEYWORDS[token.v] ?? null };
      else if (peek()?.t === "(") {
        at += 1;
        const args: ExprNode[] = [];
        if (peek()?.t !== ")")
          for (;;) {
            args.push(expression());
            if (peek()?.t === ",") {
              at += 1;
              continue;
            }
            break;
          }
        if (peek()?.t !== ")") exprStop("syntax");
        at += 1;
        if (!(EXPR_FUNCTIONS as readonly string[]).includes(token.v)) exprStop("reference");
        node = { k: "call", fn: token.v, args };
      } else node = { k: "ref", name: token.v };
    } else exprStop("syntax");
    leave();
    return node;
  };

  const unary = (): ExprNode => {
    enter();
    let node: ExprNode;
    if (isOp(["-"]) !== null) {
      at += 1;
      node = { k: "neg", arg: unary() };
    } else if (isOp(["!"]) !== null) {
      at += 1;
      node = { k: "not", arg: unary() };
    } else node = primary();
    leave();
    return node;
  };

  const product = binary(["*", "/", "%"], unary);
  const sum = binary(["+", "-"], product);
  const comparison = (): ExprNode => {
    enter();
    const left = sum();
    const op = isOp(["==", "!=", "<", "<=", ">", ">="]);
    let node = left;
    if (op !== null) {
      at += 1;
      node = { k: "bin", op, left, right: sum() };
      if (isOp(["==", "!=", "<", "<=", ">", ">="]) !== null) exprStop("syntax");
    }
    leave();
    return node;
  };
  const conjunction = binary(["&&"], comparison);
  const expression = binary(["||"], conjunction);

  const root = expression();
  if (at !== tokens.length) exprStop("syntax");
  return root;
}

function exprNumber(value: number): number | null {
  if (!Number.isFinite(value)) return null;
  return value === 0 ? 0 : value;
}

function exprTruth(value: ExprValue): boolean {
  if (value === null) return false;
  if (typeof value === "boolean") return value;
  return exprStop("type");
}

function exprPresent(value: ExprValue): boolean {
  if (value === null || value === false || value === "") return false;
  return true;
}

function exprDayNumber(value: ExprValue): number | null {
  if (typeof value !== "string") return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (match === null) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const time = Date.UTC(year, month - 1, day);
  const check = new Date(time);
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  )
    return null;
  return Math.round(time / 86_400_000);
}

export function formatExprNumber(value: number): string {
  if (Number.isInteger(value)) return String(value);
  return String(Math.round(value * 1_000_000) / 1_000_000);
}

function exprConcatPart(value: ExprValue): string {
  if (typeof value === "number") return formatExprNumber(value);
  if (typeof value === "string") return value;
  return exprStop("type");
}

export function evaluateExpression(
  source: string,
  row: ExprRow,
  rows: readonly ExprRow[],
  budget: number = EXPR_STEP_BUDGET,
): ExprResult {
  let steps = 0;
  const spend = () => {
    steps += 1;
    if (steps > budget) exprStop("budget");
  };
  try {
    if (typeof source !== "string") return { ok: false, reason: "syntax" };
    if (source.length > EXPR_MAX_CHARS) return { ok: false, reason: "budget" };
    const tree = exprParse(exprTokenize(source, spend), spend);
    let aggregating = false;

    const field = (current: ExprRow, name: string): ExprValue => {
      if (!Object.hasOwn(current.values, name)) exprStop("reference");
      const value = current.values[name];
      if (value === undefined) return null;
      if (value === null || typeof value === "string" || typeof value === "boolean") return value;
      if (typeof value === "number") return exprNumber(value);
      return exprStop("type");
    };

    const aggregate = (args: readonly ExprNode[]): ExprValue[] => {
      if (aggregating) exprStop("type");
      const only = args[0];
      if (args.length !== 1 || only === undefined) exprStop("type");
      aggregating = true;
      const values = rows.map((each) => evaluate(only, each));
      aggregating = false;
      return values;
    };

    const numbers = (values: readonly ExprValue[]): number[] =>
      values.flatMap((value) => {
        if (value === null) return [];
        if (typeof value !== "number") return exprStop("type");
        return [value];
      });

    const call = (fn: string, args: readonly ExprNode[], current: ExprRow): ExprValue => {
      switch (fn) {
        case "if": {
          const [test, then, otherwise] = args;
          if (
            args.length !== 3 ||
            test === undefined ||
            then === undefined ||
            otherwise === undefined
          )
            return exprStop("type");
          return exprTruth(evaluate(test, current))
            ? evaluate(then, current)
            : evaluate(otherwise, current);
        }
        case "round": {
          const [target, places] = args;
          if (target === undefined || args.length > 2) return exprStop("type");
          const value = evaluate(target, current);
          const digits = places === undefined ? 0 : evaluate(places, current);
          if (value === null) return null;
          if (typeof value !== "number" || typeof digits !== "number") return exprStop("type");
          if (!Number.isInteger(digits) || digits < 0 || digits > 6) return exprStop("type");
          const scale = 10 ** digits;
          return exprNumber(Math.round(value * scale) / scale);
        }
        case "days_between": {
          const [from, to] = args;
          if (args.length !== 2 || from === undefined || to === undefined) return exprStop("type");
          const start = exprDayNumber(evaluate(from, current));
          const end = exprDayNumber(evaluate(to, current));
          return start === null || end === null ? null : end - start;
        }
        case "count": {
          if (args.length === 0) {
            if (aggregating) return exprStop("type");
            return rows.length;
          }
          return aggregate(args).filter(exprPresent).length;
        }
        case "sum":
          return exprNumber(numbers(aggregate(args)).reduce((total, value) => total + value, 0));
        case "avg": {
          const values = numbers(aggregate(args));
          if (values.length === 0) return null;
          return exprNumber(values.reduce((total, value) => total + value, 0) / values.length);
        }
        case "min":
        case "max": {
          const pick = fn === "min" ? Math.min : Math.max;
          if (args.length >= 2) {
            const values = args.map((arg) => evaluate(arg, current));
            if (values.some((value) => value === null)) return null;
            return exprNumber(pick(...numbers(values)));
          }
          const values = aggregate(args).filter((value) => value !== null);
          if (values.length === 0) return null;
          if (values.every((value) => typeof value === "number"))
            return exprNumber(pick(...values));
          if (values.every((value) => typeof value === "string")) {
            const sorted = [...values].sort();
            return (fn === "min" ? sorted[0] : sorted[sorted.length - 1]) ?? null;
          }
          return exprStop("type");
        }
        default:
          return exprStop("reference");
      }
    };

    const evaluate = (node: ExprNode, current: ExprRow): ExprValue => {
      spend();
      switch (node.k) {
        case "lit":
          return node.v;
        case "ref":
          return field(current, node.name);
        case "neg": {
          const value = evaluate(node.arg, current);
          if (value === null) return null;
          if (typeof value !== "number") return exprStop("type");
          return exprNumber(-value);
        }
        case "not": {
          const value = evaluate(node.arg, current);
          return !exprTruth(value);
        }
        case "call":
          return call(node.fn, node.args, current);
        case "bin":
          return binaryOp(node.op, node.left, node.right, current);
      }
    };

    const binaryOp = (
      op: string,
      leftNode: ExprNode,
      rightNode: ExprNode,
      current: ExprRow,
    ): ExprValue => {
      if (op === "&&") {
        if (!exprTruth(evaluate(leftNode, current))) return false;
        return exprTruth(evaluate(rightNode, current));
      }
      if (op === "||") {
        if (exprTruth(evaluate(leftNode, current))) return true;
        return exprTruth(evaluate(rightNode, current));
      }
      const left = evaluate(leftNode, current);
      const right = evaluate(rightNode, current);
      if (op === "==") return left === right;
      if (op === "!=") return left !== right;
      if (op === "<" || op === "<=" || op === ">" || op === ">=") {
        if (left === null || right === null) return false;
        if (typeof left !== typeof right || typeof left === "boolean") return exprStop("type");
        if (op === "<") return left < right;
        if (op === "<=") return left <= right;
        if (op === ">") return left > right;
        return left >= right;
      }
      if (op === "+" && (typeof left === "string" || typeof right === "string")) {
        if (left === null || right === null) return null;
        return exprConcatPart(left) + exprConcatPart(right);
      }
      if (left === null || right === null) return null;
      if (typeof left !== "number" || typeof right !== "number") return exprStop("type");
      if (op === "+") return exprNumber(left + right);
      if (op === "-") return exprNumber(left - right);
      if (op === "*") return exprNumber(left * right);
      if (right === 0) return null;
      if (op === "/") return exprNumber(left / right);
      return exprNumber(left % right);
    };

    return { ok: true, value: evaluate(tree, row) };
  } catch (error) {
    if (error instanceof ExprStop) return { ok: false, reason: error.reason };
    return { ok: false, reason: "budget" };
  }
}

export function expressionReferences(source: string): string[] | null {
  try {
    let steps = 0;
    const spend = () => {
      steps += 1;
      if (steps > EXPR_STEP_BUDGET) exprStop("budget");
    };
    if (source.length > EXPR_MAX_CHARS) return null;
    const names = new Set<string>();
    const walk = (node: ExprNode) => {
      if (node.k === "ref") names.add(node.name);
      else if (node.k === "neg" || node.k === "not") walk(node.arg);
      else if (node.k === "bin") {
        walk(node.left);
        walk(node.right);
      } else if (node.k === "call") node.args.forEach(walk);
    };
    walk(exprParse(exprTokenize(source, spend), spend));
    return [...names].sort();
  } catch {
    return null;
  }
}
