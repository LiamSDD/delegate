import { CODE_LIMITS, CodeFilePathSchema, type Diagnostic } from "@delegate/studio";

const ANSI = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*[A-Za-z]`, "g");
const REPO_PREFIX = /^(?:\/vercel\/sandbox\/repo\/|.*?\/repo\/|\.\/)/;
const TOKEN = /(eyJ[\w-]+\.[\w-]+\.[\w-]+|[A-Za-z0-9_-]{40,})/g;

const TS_PAREN =
  /^(?<path>[^\s(:]+)\((?<line>\d+),(?<column>\d+)\):\s+error\s+(?<code>TS\d+):\s+(?<message>.+)$/;
const TS_PRETTY =
  /^(?<path>[^\s:]+):(?<line>\d+):(?<column>\d+)\s+-\s+error\s+(?<code>TS\d+):\s+(?<message>.+)$/;
const TS_GLOBAL = /^error\s+(?<code>TS\d+):\s+(?<message>.+)$/;
const BUILD_LOCATED =
  /(?<path>(?:[\w.@[\]-]+\/)*[\w.@[\]-]+\.(?:tsx?|css|json))(?::|\s\()(?<line>\d+):(?<column>\d+)\)?/;
const BUILD_ERROR =
  /^(?:\[vite\]|\[vite:[\w-]+\]|error|Error|\[ERROR\]|\[UNRESOLVED_IMPORT\]|x |×|Type error:)/;
const TEST_FAIL = /^(?:FAIL|×|✗)\s+(?<path>[^\s>]+\.(?:test|spec)\.tsx?)\s*(?:>\s*(?<name>.+))?$/;
const TEST_LOCATION =
  /^(?:❯|at)\s+.*?(?<path>(?:[\w.@[\]-]+\/)*[\w.@[\]-]+\.tsx?):(?<line>\d+):(?<column>\d+)/;
const ASSERTION = /^(?:AssertionError|Error|TypeError|ReferenceError|SyntaxError):\s+.+/;

export function cleanOutput(output: string): string {
  return output.replace(ANSI, "").replace(/\r\n?/g, "\n").replace(TOKEN, "[redacted]");
}

function repoPath(raw: string | undefined): string | null {
  if (raw === undefined) return null;
  const path = raw.trim().replace(REPO_PREFIX, "");
  return CodeFilePathSchema.safeParse(path).success ? path : null;
}

function positive(raw: string | undefined): number | null {
  if (raw === undefined) return null;
  const value = Number.parseInt(raw, 10);
  return Number.isInteger(value) && value > 0 ? value : null;
}

function message(raw: string): string {
  const text = raw.trim().replace(/\s+/g, " ");
  return text.length <= 500 ? text : `${text.slice(0, 499)}…`;
}

function typescript(lines: readonly string[]): Diagnostic[] {
  const found: Diagnostic[] = [];
  for (const line of lines) {
    const match = TS_PAREN.exec(line) ?? TS_PRETTY.exec(line);
    if (match?.groups !== undefined) {
      found.push({
        source: "typescript",
        path: repoPath(match.groups.path),
        line: positive(match.groups.line),
        column: positive(match.groups.column),
        code: match.groups.code ?? null,
        message: message(match.groups.message ?? "Type error"),
      });
      continue;
    }
    const global = TS_GLOBAL.exec(line);
    if (global?.groups !== undefined)
      found.push({
        source: "typescript",
        path: null,
        line: null,
        column: null,
        code: global.groups.code ?? null,
        message: message(global.groups.message ?? "Type error"),
      });
  }
  return found;
}

function build(lines: readonly string[]): Diagnostic[] {
  const found: Diagnostic[] = [];
  lines.forEach((line, index) => {
    if (!BUILD_ERROR.test(line.trim())) return;
    const window = [line, lines[index + 1] ?? "", lines[index + 2] ?? ""].join(" ");
    const located = BUILD_LOCATED.exec(window);
    found.push({
      source: "build",
      path: repoPath(located?.groups?.path),
      line: positive(located?.groups?.line),
      column: positive(located?.groups?.column),
      code: null,
      message: message(line.trim().replace(BUILD_ERROR, "") || line),
    });
  });
  return found;
}

function tests(lines: readonly string[]): Diagnostic[] {
  const found: Diagnostic[] = [];
  lines.forEach((line, index) => {
    const failed = TEST_FAIL.exec(line.trim());
    if (failed?.groups === undefined) return;
    const following = lines.slice(index + 1, index + 12).map((next) => next.trim());
    const reason = following.find((next) => ASSERTION.test(next));
    const location = following
      .map((next) => TEST_LOCATION.exec(next))
      .find((match) => match?.groups !== undefined);
    found.push({
      source: "test",
      path: repoPath(location?.groups?.path ?? failed.groups.path),
      line: positive(location?.groups?.line),
      column: positive(location?.groups?.column),
      code: null,
      message: message(
        [failed.groups.name, reason].filter((part) => part !== undefined).join(": ") ||
          "Test failed",
      ),
    });
  });
  return found;
}

function unique(diagnostics: readonly Diagnostic[]): Diagnostic[] {
  const seen = new Set<string>();
  return diagnostics.filter((diagnostic) => {
    const key = `${diagnostic.path ?? ""}:${String(diagnostic.line)}:${diagnostic.message}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function parseDiagnostics(
  source: Diagnostic["source"],
  output: string,
): readonly Diagnostic[] {
  const lines = cleanOutput(output).split("\n");
  const parsed =
    source === "typescript"
      ? typescript(lines)
      : source === "build"
        ? [...typescript(lines), ...build(lines)]
        : source === "test"
          ? tests(lines)
          : [];
  return unique(parsed).slice(0, CODE_LIMITS.diagnosticsPerRound);
}
