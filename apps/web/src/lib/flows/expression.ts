import { type FlowScope, resolvePath } from "./template";

export const EXPRESSION_MAX_CHARS = 500;
const MAX_TOKENS = 120;
const MAX_DEPTH = 24;

export class ExpressionError extends Error {
  override readonly name = "ExpressionError";
}

type Token =
  | { kind: "number"; value: number }
  | { kind: "string"; value: string }
  | { kind: "word"; value: string }
  | { kind: "path"; value: string }
  | { kind: "op"; value: string }
  | { kind: "punct"; value: "(" | ")" | "," };

const OPERATORS = ["==", "!=", ">=", "<=", "&&", "||", ">", "<", "!"];
const WORD_OPERATORS = new Set(["contains", "startsWith", "endsWith", "and", "or", "not"]);
const LITERALS = new Set(["true", "false", "null"]);
const FUNCTIONS = new Set(["len", "exists", "lower", "upper", "number", "string", "trim"]);
const PATH = /^[A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z0-9_-]+|\[\d{1,4}\])*/;

function readString(source: string, start: number): { value: string; end: number } {
  const quote = source[start];
  let value = "";
  for (let index = start + 1; index < source.length; index += 1) {
    const char = source[index];
    if (char === "\\") {
      const next = source[index + 1];
      if (next === undefined) break;
      value += next === "n" ? "\n" : next === "t" ? "\t" : next;
      index += 1;
      continue;
    }
    if (char === quote) return { value, end: index + 1 };
    value += char ?? "";
  }
  throw new ExpressionError("A quoted string is not closed.");
}

export function tokenize(source: string): Token[] {
  if (source.length > EXPRESSION_MAX_CHARS)
    throw new ExpressionError(
      `Keep the condition under ${String(EXPRESSION_MAX_CHARS)} characters.`,
    );
  const tokens: Token[] = [];
  let index = 0;
  while (index < source.length) {
    const rest = source.slice(index);
    const char = source[index] ?? "";
    if (/\s/.test(char)) {
      index += 1;
      continue;
    }
    if (char === '"' || char === "'") {
      const read = readString(source, index);
      tokens.push({ kind: "string", value: read.value });
      index = read.end;
    } else if (/[0-9]/.test(char) || (char === "-" && /^-[0-9]/.test(rest))) {
      const match = /^-?\d+(\.\d+)?/.exec(rest)?.[0] ?? "";
      tokens.push({ kind: "number", value: Number(match) });
      index += match.length;
    } else if (char === "(" || char === ")" || char === ",") {
      tokens.push({ kind: "punct", value: char });
      index += 1;
    } else {
      const op = OPERATORS.find((candidate) => rest.startsWith(candidate));
      if (op !== undefined) {
        tokens.push({ kind: "op", value: op });
        index += op.length;
      } else {
        const path = PATH.exec(rest)?.[0];
        if (path === undefined) throw new ExpressionError(`Unexpected character "${char}".`);
        if (WORD_OPERATORS.has(path)) tokens.push({ kind: "op", value: path });
        else if (LITERALS.has(path) || FUNCTIONS.has(path))
          tokens.push({ kind: "word", value: path });
        else tokens.push({ kind: "path", value: path });
        index += path.length;
      }
    }
    if (tokens.length > MAX_TOKENS) throw new ExpressionError("The condition is too long.");
  }
  return tokens;
}

export type ExpressionNode =
  | { kind: "literal"; value: unknown }
  | { kind: "path"; path: string }
  | { kind: "not"; operand: ExpressionNode }
  | { kind: "binary"; op: string; left: ExpressionNode; right: ExpressionNode }
  | { kind: "call"; name: string; args: ExpressionNode[] };

const COMPARISONS = new Set([
  "==",
  "!=",
  ">",
  ">=",
  "<",
  "<=",
  "contains",
  "startsWith",
  "endsWith",
]);

class Parser {
  private index = 0;
  constructor(private readonly tokens: Token[]) {}

  parse(): ExpressionNode {
    if (this.tokens.length === 0) throw new ExpressionError("Write a condition.");
    const node = this.or(0);
    if (this.index < this.tokens.length) throw new ExpressionError("Unexpected text at the end.");
    return node;
  }

  private peek(): Token | undefined {
    return this.tokens[this.index];
  }

  private isOp(...values: string[]): boolean {
    const token = this.peek();
    return token?.kind === "op" && values.includes(token.value);
  }

  private guard(depth: number): void {
    if (depth > MAX_DEPTH) throw new ExpressionError("The condition nests too deeply.");
  }

  private or(depth: number): ExpressionNode {
    this.guard(depth);
    let left = this.and(depth + 1);
    while (this.isOp("||", "or")) {
      this.index += 1;
      left = { kind: "binary", op: "||", left, right: this.and(depth + 1) };
    }
    return left;
  }

  private and(depth: number): ExpressionNode {
    this.guard(depth);
    let left = this.not(depth + 1);
    while (this.isOp("&&", "and")) {
      this.index += 1;
      left = { kind: "binary", op: "&&", left, right: this.not(depth + 1) };
    }
    return left;
  }

  private not(depth: number): ExpressionNode {
    this.guard(depth);
    if (this.isOp("!", "not")) {
      this.index += 1;
      return { kind: "not", operand: this.not(depth + 1) };
    }
    return this.comparison(depth + 1);
  }

  private comparison(depth: number): ExpressionNode {
    const left = this.primary(depth + 1);
    const token = this.peek();
    if (token?.kind === "op" && COMPARISONS.has(token.value)) {
      this.index += 1;
      return { kind: "binary", op: token.value, left, right: this.primary(depth + 1) };
    }
    return left;
  }

  private primary(depth: number): ExpressionNode {
    this.guard(depth);
    const token = this.peek();
    if (token === undefined) throw new ExpressionError("The condition ends too early.");
    this.index += 1;
    if (token.kind === "number" || token.kind === "string")
      return { kind: "literal", value: token.value };
    if (token.kind === "path") return { kind: "path", path: token.value };
    if (token.kind === "punct" && token.value === "(") {
      const inner = this.or(depth + 1);
      this.expect(")");
      return inner;
    }
    if (token.kind === "word") {
      if (token.value === "true") return { kind: "literal", value: true };
      if (token.value === "false") return { kind: "literal", value: false };
      if (token.value === "null") return { kind: "literal", value: null };
      this.expect("(");
      const args: ExpressionNode[] = [];
      if (!(this.peek()?.kind === "punct" && this.peek()?.value === ")")) {
        args.push(this.or(depth + 1));
        while (this.peek()?.kind === "punct" && this.peek()?.value === ",") {
          this.index += 1;
          args.push(this.or(depth + 1));
        }
      }
      this.expect(")");
      if (args.length !== 1) throw new ExpressionError(`${token.value}() takes one value.`);
      return { kind: "call", name: token.value, args };
    }
    throw new ExpressionError("Unexpected operator.");
  }

  private expect(value: "(" | ")"): void {
    const token = this.peek();
    if (token?.kind !== "punct" || token.value !== value)
      throw new ExpressionError(`Expected "${value}".`);
    this.index += 1;
  }
}

export function parseExpression(source: string): ExpressionNode {
  return new Parser(tokenize(source)).parse();
}

function truthy(value: unknown): boolean {
  if (Array.isArray(value)) return value.length > 0;
  if (typeof value === "object" && value !== null) return Object.keys(value).length > 0;
  return Boolean(value);
}

function looseEqual(left: unknown, right: unknown): boolean {
  if (left === right) return true;
  if (left === undefined || right === undefined)
    return (left === undefined || left === null) && (right === undefined || right === null);
  if (typeof left === "number" && typeof right === "string") return String(left) === right;
  if (typeof left === "string" && typeof right === "number") return left === String(right);
  if (typeof left === "object" && typeof right === "object")
    return JSON.stringify(left) === JSON.stringify(right);
  return false;
}

function asNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "" && Number.isFinite(Number(value)))
    return Number(value);
  return null;
}

function compare(op: string, left: unknown, right: unknown): boolean {
  const a = asNumber(left);
  const b = asNumber(right);
  if (a !== null && b !== null) {
    if (op === ">") return a > b;
    if (op === ">=") return a >= b;
    if (op === "<") return a < b;
    return a <= b;
  }
  if (typeof left === "string" && typeof right === "string") {
    if (op === ">") return left > right;
    if (op === ">=") return left >= right;
    if (op === "<") return left < right;
    return left <= right;
  }
  return false;
}

function textOf(value: unknown): string {
  if (value === undefined || value === null) return "";
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return JSON.stringify(value);
}

function contains(left: unknown, right: unknown): boolean {
  if (Array.isArray(left)) return left.some((item) => looseEqual(item, right));
  if (typeof left === "string") return left.toLowerCase().includes(textOf(right).toLowerCase());
  if (typeof left === "object" && left !== null && typeof right === "string")
    return Object.hasOwn(left, right);
  return false;
}

function call(name: string, value: unknown): unknown {
  switch (name) {
    case "len":
      if (Array.isArray(value) || typeof value === "string") return value.length;
      if (typeof value === "object" && value !== null) return Object.keys(value).length;
      return 0;
    case "exists":
      return value !== undefined && value !== null && value !== "";
    case "lower":
      return textOf(value).toLowerCase();
    case "upper":
      return textOf(value).toUpperCase();
    case "trim":
      return textOf(value).trim();
    case "number":
      return asNumber(value);
    default:
      return textOf(value);
  }
}

function evaluateNode(node: ExpressionNode, scope: FlowScope): unknown {
  switch (node.kind) {
    case "literal":
      return node.value;
    case "path":
      return resolvePath(scope, node.path);
    case "not":
      return !truthy(evaluateNode(node.operand, scope));
    case "call":
      return call(node.name, evaluateNode(node.args[0] ?? { kind: "literal", value: null }, scope));
    case "binary": {
      if (node.op === "&&")
        return truthy(evaluateNode(node.left, scope)) && truthy(evaluateNode(node.right, scope));
      if (node.op === "||")
        return truthy(evaluateNode(node.left, scope)) || truthy(evaluateNode(node.right, scope));
      const left = evaluateNode(node.left, scope);
      const right = evaluateNode(node.right, scope);
      switch (node.op) {
        case "==":
          return looseEqual(left, right);
        case "!=":
          return !looseEqual(left, right);
        case "contains":
          return contains(left, right);
        case "startsWith":
          return textOf(left).startsWith(textOf(right));
        case "endsWith":
          return textOf(left).endsWith(textOf(right));
        default:
          return compare(node.op, left, right);
      }
    }
  }
}

export function evaluateCondition(source: string, scope: FlowScope): boolean {
  return truthy(evaluateNode(parseExpression(source), scope));
}

export function expressionProblem(source: string): string | null {
  try {
    parseExpression(source);
    return null;
  } catch (error) {
    return error instanceof ExpressionError ? error.message : "The condition is not valid.";
  }
}
