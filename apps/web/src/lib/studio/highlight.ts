export type TokenKind =
  | "plain"
  | "keyword"
  | "string"
  | "comment"
  | "number"
  | "function"
  | "tag"
  | "attr"
  | "punct"
  | "inserted"
  | "deleted";

export interface CodeToken {
  kind: TokenKind;
  text: string;
}

export type CodeLanguage =
  "script" | "jsx" | "json" | "css" | "markup" | "shell" | "sql" | "python" | "yaml" | "diff";

interface LanguageEntry {
  language: CodeLanguage;
  label: string;
}

const LANGUAGES: Readonly<Record<string, LanguageEntry>> = {
  ts: { language: "script", label: "TypeScript" },
  mts: { language: "script", label: "TypeScript" },
  cts: { language: "script", label: "TypeScript" },
  typescript: { language: "script", label: "TypeScript" },
  tsx: { language: "jsx", label: "TSX" },
  js: { language: "script", label: "JavaScript" },
  mjs: { language: "script", label: "JavaScript" },
  cjs: { language: "script", label: "JavaScript" },
  javascript: { language: "script", label: "JavaScript" },
  jsx: { language: "jsx", label: "JSX" },
  json: { language: "json", label: "JSON" },
  jsonc: { language: "json", label: "JSON" },
  json5: { language: "json", label: "JSON" },
  css: { language: "css", label: "CSS" },
  scss: { language: "css", label: "SCSS" },
  html: { language: "markup", label: "HTML" },
  htm: { language: "markup", label: "HTML" },
  xml: { language: "markup", label: "XML" },
  svg: { language: "markup", label: "SVG" },
  sh: { language: "shell", label: "Shell" },
  shell: { language: "shell", label: "Shell" },
  console: { language: "shell", label: "Shell" },
  bash: { language: "shell", label: "Bash" },
  zsh: { language: "shell", label: "Zsh" },
  sql: { language: "sql", label: "SQL" },
  postgres: { language: "sql", label: "SQL" },
  postgresql: { language: "sql", label: "SQL" },
  python: { language: "python", label: "Python" },
  py: { language: "python", label: "Python" },
  yaml: { language: "yaml", label: "YAML" },
  yml: { language: "yaml", label: "YAML" },
  diff: { language: "diff", label: "Diff" },
  patch: { language: "diff", label: "Diff" },
};

function entryFor(lang: string | null): LanguageEntry | null {
  if (lang === null) return null;
  return LANGUAGES[lang.trim().toLowerCase()] ?? null;
}

export function codeLanguage(lang: string | null): CodeLanguage | null {
  return entryFor(lang)?.language ?? null;
}

export function languageLabel(lang: string | null): string | null {
  const name = lang?.trim() ?? "";
  if (name === "") return null;
  return entryFor(name)?.label ?? name;
}

type Push = (kind: TokenKind, text: string) => void;

function words(list: string): ReadonlySet<string> {
  return new Set(list.split(" "));
}

const SCRIPT_KEYWORDS = words(
  "abstract as async await break case catch class const continue debugger declare default delete do else enum export extends false finally for from function get if implements import in infer instanceof interface keyof let namespace new null of override private protected public readonly return satisfies set static super switch this throw true try type typeof undefined var void while with yield",
);

const PYTHON_KEYWORDS = words(
  "False None True and as assert async await break class continue def del elif else except finally for from global if import in is lambda match nonlocal not or pass raise return try while with yield case self",
);

const SHELL_KEYWORDS = words(
  "if then else elif fi for in do done case esac while until function return export local readonly declare unset source alias set break continue exit",
);

const SHELL_COMMAND_PREFIXES = words("if then else elif do while until sudo time exec env !");

const SHELL_OPERATORS = new Set("|&;()<>`");

const SQL_KEYWORDS = words(
  "add all alter and any as asc begin between by case cascade check column commit constraint create cross current_date current_timestamp database default delete desc distinct drop else end exists false foreign from full function grant group having if in index inner insert into is join key left like limit not null offset on or order outer policy primary references replace returning revoke right role rollback row schema select set table then to transaction trigger true truncate union unique update using values view when where with",
);

const PUNCTUATION = new Set("{}[]()<>;,.:=+-*/%!&|^~?@#\\");

const IDENT_START = /[A-Za-z_$]/;
const IDENT = /[A-Za-z_$][\w$]*/y;
const DIGIT = /\d/;
const NUMBER =
  /0[xXbBoO][\da-fA-F_]+n?|\d[\d_]*(?:\.[\d_]+)?(?:[eE][+-]?\d+)?n?|\.\d[\d_]*(?:[eE][+-]?\d+)?/y;
const SPACES = /[ \t\r\n]+/y;

function stickyMatch(pattern: RegExp, code: string, index: number): string | null {
  pattern.lastIndex = index;
  const match = pattern.exec(code);
  return match === null ? null : match[0];
}

function isIdentChar(char: string): boolean {
  return char !== "" && /[\w$]/.test(char);
}

function lineEnd(code: string, index: number): number {
  const end = code.indexOf("\n", index);
  return end === -1 ? code.length : end;
}

function quotedEnd(code: string, start: number, quote: string, multiline: boolean): number {
  let index = start + quote.length;
  while (index < code.length) {
    const char = code.charAt(index);
    if (char === "\\") {
      index += 2;
      continue;
    }
    if (code.startsWith(quote, index)) return index + quote.length;
    if (char === "\n" && !multiline) return index;
    index += 1;
  }
  return code.length;
}

function blockEnd(code: string, start: number, close: string): number {
  const end = code.indexOf(close, start);
  return end === -1 ? code.length : end + close.length;
}

function nextNonSpace(code: string, index: number): string {
  let cursor = index;
  while (cursor < code.length) {
    const char = code.charAt(cursor);
    if (char !== " " && char !== "\t") return char;
    cursor += 1;
  }
  return "";
}

function runEnd(code: string, index: number, chars: ReadonlySet<string>): number {
  let end = index;
  while (end < code.length && chars.has(code.charAt(end))) end += 1;
  return end;
}

function punctRun(code: string, index: number): number {
  return runEnd(code, index, PUNCTUATION);
}

type JsxFrame =
  { mode: "tag"; closing: boolean } | { mode: "children" } | { mode: "expr"; depth: number };

const TAG_PRECEDERS = new Set([
  "",
  "(",
  ",",
  "=",
  "?",
  ":",
  "{",
  "}",
  ";",
  ">",
  "&",
  "|",
  "[",
  "!",
]);

function scanScript(code: string, push: Push, jsx: boolean): void {
  const frames: JsxFrame[] = [];
  let previous = "";
  let index = 0;

  const emit = (kind: TokenKind, end: number) => {
    const text = code.slice(index, end);
    push(kind, text);
    if (kind !== "comment" && text.trim() !== "") previous = text;
    index = end;
  };

  const opensTag = (): boolean => {
    const after = code.charAt(index + 1);
    if (after === "/") return true;
    if (after !== ">" && !/[A-Za-z]/.test(after)) return false;
    return TAG_PRECEDERS.has(previous.slice(-1)) || previous === "return";
  };

  const tagName = (): void => {
    let end = index + 1;
    if (code.charAt(end) === "/") end += 1;
    while (end < code.length && /[\w.:-]/.test(code.charAt(end))) end += 1;
    const closing = code.charAt(index + 1) === "/";
    emit("tag", end);
    frames.push({ mode: "tag", closing });
  };

  while (index < code.length) {
    const frame = frames.at(-1);
    const char = code.charAt(index);
    const next = code.charAt(index + 1);

    if (frame?.mode === "tag") {
      const spaces = stickyMatch(SPACES, code, index);
      if (spaces !== null) {
        emit("plain", index + spaces.length);
      } else if (char === ">" || (char === "/" && next === ">")) {
        emit("tag", index + (char === ">" ? 1 : 2));
        frames.pop();
        if (char === ">" && !frame.closing) frames.push({ mode: "children" });
        else if (frame.closing && frames.at(-1)?.mode === "children") frames.pop();
      } else if (char === '"' || char === "'") {
        emit("string", quotedEnd(code, index, char, true));
      } else if (char === "{") {
        emit("punct", index + 1);
        frames.push({ mode: "expr", depth: 0 });
      } else if (/[A-Za-z_:]/.test(char)) {
        let end = index + 1;
        while (end < code.length && /[\w:.-]/.test(code.charAt(end))) end += 1;
        emit("attr", end);
      } else {
        emit(PUNCTUATION.has(char) ? "punct" : "plain", index + 1);
      }
      continue;
    }

    if (frame?.mode === "children") {
      if (char === "<") {
        tagName();
      } else if (char === "{") {
        emit("punct", index + 1);
        frames.push({ mode: "expr", depth: 0 });
      } else {
        let end = index + 1;
        while (end < code.length && code.charAt(end) !== "<" && code.charAt(end) !== "{") end += 1;
        emit("plain", end);
      }
      continue;
    }

    const spaces = stickyMatch(SPACES, code, index);
    if (spaces !== null) {
      emit("plain", index + spaces.length);
      continue;
    }
    if (char === "/" && next === "/") {
      emit("comment", lineEnd(code, index));
      continue;
    }
    if (char === "/" && next === "*") {
      emit("comment", blockEnd(code, index + 2, "*/"));
      continue;
    }
    if (char === '"' || char === "'") {
      emit("string", quotedEnd(code, index, char, false));
      continue;
    }
    if (char === "`") {
      emit("string", quotedEnd(code, index, "`", true));
      continue;
    }
    if (jsx && char === "<" && opensTag()) {
      tagName();
      continue;
    }
    if (frame?.mode === "expr" && (char === "{" || char === "}")) {
      if (char === "{") frame.depth += 1;
      else if (frame.depth === 0) frames.pop();
      else frame.depth -= 1;
      emit("punct", index + 1);
      continue;
    }
    if (
      (DIGIT.test(char) || (char === "." && DIGIT.test(next))) &&
      !isIdentChar(code.charAt(index - 1))
    ) {
      const number = stickyMatch(NUMBER, code, index);
      if (number !== null) {
        emit("number", index + number.length);
        continue;
      }
    }
    if (IDENT_START.test(char)) {
      const word = stickyMatch(IDENT, code, index) ?? char;
      const end = index + word.length;
      if (SCRIPT_KEYWORDS.has(word)) emit("keyword", end);
      else if (previous === "function" || nextNonSpace(code, end) === "(") emit("function", end);
      else emit("plain", end);
      continue;
    }
    if (PUNCTUATION.has(char)) {
      emit("punct", jsx ? index + 1 : punctRun(code, index));
      continue;
    }
    emit("plain", index + 1);
  }
}

function scanJson(code: string, push: Push): void {
  let index = 0;
  while (index < code.length) {
    const char = code.charAt(index);
    const spaces = stickyMatch(SPACES, code, index);
    if (spaces !== null) {
      push("plain", spaces);
      index += spaces.length;
    } else if (char === '"') {
      const end = quotedEnd(code, index, '"', false);
      push(nextNonSpace(code, end) === ":" ? "attr" : "string", code.slice(index, end));
      index = end;
    } else if (char === "/" && code.charAt(index + 1) === "/") {
      const end = lineEnd(code, index);
      push("comment", code.slice(index, end));
      index = end;
    } else if (char === "/" && code.charAt(index + 1) === "*") {
      const end = blockEnd(code, index + 2, "*/");
      push("comment", code.slice(index, end));
      index = end;
    } else if (char === "-" || DIGIT.test(char)) {
      const number = stickyMatch(/-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/y, code, index);
      const text = number ?? char;
      push(number === null ? "plain" : "number", text);
      index += text.length;
    } else if (IDENT_START.test(char)) {
      const word = stickyMatch(IDENT, code, index) ?? char;
      push(word === "true" || word === "false" || word === "null" ? "keyword" : "plain", word);
      index += word.length;
    } else {
      push("{}[],:".includes(char) ? "punct" : "plain", char);
      index += 1;
    }
  }
}

const CSS_WORD = /(?:[\w.#-]|::?[\w-])+/y;

function scanCss(code: string, push: Push): void {
  let index = 0;
  let inValue = false;
  while (index < code.length) {
    const char = code.charAt(index);
    const next = code.charAt(index + 1);
    const spaces = stickyMatch(SPACES, code, index);
    const word = /[\w.#:-]/.test(char) ? stickyMatch(CSS_WORD, code, index) : null;
    let end = index + 1;
    let kind: TokenKind = "plain";
    if (spaces !== null) {
      end = index + spaces.length;
    } else if (char === "/" && next === "*") {
      end = blockEnd(code, index + 2, "*/");
      kind = "comment";
    } else if (char === '"' || char === "'") {
      end = quotedEnd(code, index, char, false);
      kind = "string";
    } else if (char === "@" || (char === "!" && /[a-z]/i.test(next))) {
      end = index + 1 + (stickyMatch(/[\w-]+/y, code, index + 1) ?? "").length;
      kind = "keyword";
    } else if (inValue && char === "#") {
      end = index + 1 + (stickyMatch(/[\da-fA-F]+/y, code, index + 1) ?? "").length;
      kind = "number";
    } else if (
      inValue &&
      (DIGIT.test(char) || ((char === "." || char === "-") && DIGIT.test(next))) &&
      !/[\w-]/.test(code.charAt(index - 1))
    ) {
      end =
        index + (stickyMatch(/-?(?:\d+\.?\d*|\.\d+)(?:%|[a-zA-Z]+)?/y, code, index) ?? char).length;
      kind = "number";
    } else if (word !== null) {
      end = index + word.length;
      if (inValue) {
        kind =
          nextNonSpace(code, end) === "(" ? "function" : word.startsWith("--") ? "attr" : "plain";
      } else if (/^[\w-]+$/.test(word) && nextNonSpace(code, end) === ":") {
        kind = "attr";
      } else {
        kind = "tag";
      }
    } else if ("{}();:,>+~*=[]".includes(char)) {
      kind = "punct";
      if (char === ":") inValue = true;
      if (char === ";" || char === "{" || char === "}") inValue = false;
    }
    push(kind, code.slice(index, end));
    index = end;
  }
}

function scanMarkup(code: string, push: Push): void {
  let index = 0;
  while (index < code.length) {
    if (code.startsWith("<!--", index)) {
      const end = blockEnd(code, index + 4, "-->");
      push("comment", code.slice(index, end));
      index = end;
      continue;
    }
    if (code.startsWith("<![CDATA[", index)) {
      const end = blockEnd(code, index + 9, "]]>");
      push("string", code.slice(index, end));
      index = end;
      continue;
    }
    const after = code.charAt(index + 1);
    if (code.charAt(index) === "<" && /[A-Za-z/!?]/.test(after)) {
      const name = stickyMatch(/<[/!?]?[\w:.-]*/y, code, index) ?? "<";
      push("tag", name);
      index += name.length;
      while (index < code.length) {
        const char = code.charAt(index);
        if (char === ">" || ((char === "/" || char === "?") && code.charAt(index + 1) === ">")) {
          const close = char === ">" ? 1 : 2;
          push("tag", code.slice(index, index + close));
          index += close;
          break;
        }
        const spaces = stickyMatch(SPACES, code, index);
        if (spaces !== null) {
          push("plain", spaces);
          index += spaces.length;
        } else if (char === '"' || char === "'") {
          const end = blockEnd(code, index + 1, char);
          push("string", code.slice(index, end));
          index = end;
        } else if (char === "=") {
          push("punct", char);
          index += 1;
          const bare = stickyMatch(/[^\s"'=<>`]+/y, code, index);
          if (bare !== null) {
            push("string", bare);
            index += bare.length;
          }
        } else {
          const attr = stickyMatch(/[^\s"'=<>/]+/y, code, index) ?? char;
          push("attr", attr);
          index += attr.length;
        }
      }
      continue;
    }
    let end = code.indexOf("<", index + 1);
    if (end === -1) end = code.length;
    push("plain", code.slice(index, end));
    index = end;
  }
}

function scanShell(code: string, push: Push): void {
  let index = 0;
  let commandPosition = true;
  while (index < code.length) {
    const char = code.charAt(index);
    const previous = code.charAt(index - 1);
    const atLineStart = index === 0 || previous === "\n";
    if (char === "\n") {
      push("plain", char);
      index += 1;
      commandPosition = true;
      continue;
    }
    const spaces = stickyMatch(/[ \t]+/y, code, index);
    if (spaces !== null) {
      push("plain", spaces);
      index += spaces.length;
      continue;
    }
    if (atLineStart && (char === "$" || char === ">") && code.charAt(index + 1) === " ") {
      push("punct", char);
      index += 1;
      continue;
    }
    if (char === "#" && (atLineStart || previous === " " || previous === "\t")) {
      const end = lineEnd(code, index);
      push("comment", code.slice(index, end));
      index = end;
      continue;
    }
    if (char === "'") {
      const end = blockEnd(code, index + 1, "'");
      push("string", code.slice(index, end));
      index = end;
      commandPosition = false;
      continue;
    }
    if (char === '"') {
      const end = quotedEnd(code, index, '"', true);
      push("string", code.slice(index, end));
      index = end;
      commandPosition = false;
      continue;
    }
    if (char === "$") {
      const variable =
        code.charAt(index + 1) === "{"
          ? code.slice(index, blockEnd(code, index + 2, "}"))
          : (stickyMatch(/\$(?:[A-Za-z_]\w*|[0-9?@#*!$-])/y, code, index) ?? "");
      if (variable !== "" && !variable.includes("\n")) {
        push("attr", variable);
        index += variable.length;
        commandPosition = false;
        continue;
      }
      if (code.charAt(index + 1) === "(") {
        push("punct", "$(");
        index += 2;
        commandPosition = true;
        continue;
      }
    }
    if (char === "\\") {
      const escaped = code.slice(index, index + 2);
      push("plain", escaped);
      index += escaped.length;
      continue;
    }
    if (SHELL_OPERATORS.has(char)) {
      const end = runEnd(code, index, SHELL_OPERATORS);
      push("punct", code.slice(index, end));
      if (char !== ">" && char !== "<") commandPosition = true;
      index = end;
      continue;
    }
    const word = stickyMatch(/[^\s|&;()<>"'`$\\]+/y, code, index) ?? char;
    const assignment = commandPosition ? /^[A-Za-z_]\w*=/.exec(word) : null;
    if (assignment !== null) {
      const name = assignment[0].slice(0, -1);
      push("attr", name);
      push("punct", "=");
      push("plain", word.slice(assignment[0].length));
      index += word.length;
      continue;
    }
    if (SHELL_KEYWORDS.has(word)) {
      push("keyword", word);
      commandPosition = SHELL_COMMAND_PREFIXES.has(word);
    } else if (commandPosition) {
      push("function", word);
      commandPosition = SHELL_COMMAND_PREFIXES.has(word);
    } else {
      push("plain", word);
    }
    index += word.length;
  }
}

function scanSql(code: string, push: Push): void {
  let index = 0;
  while (index < code.length) {
    const char = code.charAt(index);
    const next = code.charAt(index + 1);
    const spaces = stickyMatch(SPACES, code, index);
    if (spaces !== null) {
      push("plain", spaces);
      index += spaces.length;
      continue;
    }
    let end = index + 1;
    let kind: TokenKind = "plain";
    if (char === "-" && next === "-") {
      end = lineEnd(code, index);
      kind = "comment";
    } else if (char === "/" && next === "*") {
      end = blockEnd(code, index + 2, "*/");
      kind = "comment";
    } else if (char === "'") {
      end = index + 1;
      while (end < code.length) {
        if (code.charAt(end) === "'") {
          if (code.charAt(end + 1) !== "'") break;
          end += 1;
        }
        end += 1;
      }
      end = Math.min(end + 1, code.length);
      kind = "string";
    } else if (char === '"') {
      end = blockEnd(code, index + 1, '"');
      kind = "attr";
    } else if (DIGIT.test(char) && !isIdentChar(code.charAt(index - 1))) {
      end = index + (stickyMatch(/\d+(?:\.\d+)?/y, code, index) ?? char).length;
      kind = "number";
    } else if (/[A-Za-z_]/.test(char)) {
      const word = stickyMatch(/[A-Za-z_]\w*/y, code, index) ?? char;
      end = index + word.length;
      if (SQL_KEYWORDS.has(word.toLowerCase())) kind = "keyword";
      else if (nextNonSpace(code, end) === "(") kind = "function";
    } else if (PUNCTUATION.has(char)) {
      end = punctRun(code, index);
      kind = "punct";
    }
    push(kind, code.slice(index, end));
    index = end;
  }
}

function scanPython(code: string, push: Push): void {
  let index = 0;
  while (index < code.length) {
    const char = code.charAt(index);
    const spaces = stickyMatch(SPACES, code, index);
    if (spaces !== null) {
      push("plain", spaces);
      index += spaces.length;
      continue;
    }
    let end = index + 1;
    let kind: TokenKind = "plain";
    const prefix = stickyMatch(/[rRbBuUfF]{0,2}(?:"""|'''|"|')/y, code, index);
    if (char === "#") {
      end = lineEnd(code, index);
      kind = "comment";
    } else if (prefix !== null && !isIdentChar(code.charAt(index - 1))) {
      const quote = prefix.replace(/^[rRbBuUfF]+/, "");
      const start = index + prefix.length - quote.length;
      end = quotedEnd(code, start, quote, quote.length === 3);
      kind = "string";
    } else if (char === "@" && IDENT_START.test(code.charAt(index + 1))) {
      end = index + 1 + (stickyMatch(/[\w.]+/y, code, index + 1) ?? "").length;
      kind = "attr";
    } else if (
      (DIGIT.test(char) || (char === "." && DIGIT.test(code.charAt(index + 1)))) &&
      !isIdentChar(code.charAt(index - 1))
    ) {
      end = index + (stickyMatch(NUMBER, code, index) ?? char).length;
      kind = "number";
    } else if (/[A-Za-z_]/.test(char)) {
      const word = stickyMatch(/[A-Za-z_]\w*/y, code, index) ?? char;
      end = index + word.length;
      if (PYTHON_KEYWORDS.has(word)) kind = "keyword";
      else if (nextNonSpace(code, end) === "(") kind = "function";
    } else if (PUNCTUATION.has(char)) {
      end = punctRun(code, index);
      kind = "punct";
    }
    push(kind, code.slice(index, end));
    index = end;
  }
}

const YAML_CONSTANTS = words("true false null yes no on off ~ True False Null TRUE FALSE NULL");
const YAML_NUMBER = /^[-+]?(?:\d[\d_]*(?:\.\d*)?(?:[eE][-+]?\d+)?|\.\d+|0x[\da-fA-F]+)$/;

function yamlCommentStart(line: string, from: number): number {
  for (let index = from; index < line.length; index += 1) {
    if (line.charAt(index) === "#" && (index === 0 || /\s/.test(line.charAt(index - 1))))
      return index;
  }
  return -1;
}

const YAML_INDICATORS = new Set(["&", "*", "!", "|", ">"]);

function pushYamlValue(value: string, push: Push): void {
  let rest = value;
  for (;;) {
    const lead = /^\s*/.exec(rest)?.[0] ?? "";
    push("plain", lead);
    rest = rest.slice(lead.length);
    const indicator = rest.charAt(0);
    if (!YAML_INDICATORS.has(indicator)) break;
    const marker = /^\S+/.exec(rest)?.[0] ?? indicator;
    push(indicator === "|" || indicator === ">" ? "punct" : "keyword", marker);
    rest = rest.slice(marker.length);
  }
  if (rest === "") return;
  const first = rest.charAt(0);
  if (first === "#") {
    push("comment", rest);
    return;
  }
  if (first === '"' || first === "'") {
    const end = quotedEnd(rest, 0, first, false);
    push("string", rest.slice(0, end));
    rest = rest.slice(end);
    const comment = yamlCommentStart(rest, 0);
    if (comment === -1) {
      push("plain", rest);
    } else {
      push("plain", rest.slice(0, comment));
      push("comment", rest.slice(comment));
    }
    return;
  }
  const comment = yamlCommentStart(rest, 0);
  const scalarText = comment === -1 ? rest : rest.slice(0, comment);
  const scalar = scalarText.trimEnd();
  const kind: TokenKind = YAML_CONSTANTS.has(scalar)
    ? "keyword"
    : YAML_NUMBER.test(scalar)
      ? "number"
      : "plain";
  push(kind, scalar);
  push("plain", scalarText.slice(scalar.length));
  if (comment !== -1) push("comment", rest.slice(comment));
}

function yamlKeyEnd(line: string, from: number): number {
  const first = line.charAt(from);
  if (first === '"' || first === "'") {
    const end = quotedEnd(line, from, first, false);
    return line.charAt(end) === ":" && /^\s?$/.test(line.charAt(end + 1)) ? end : -1;
  }
  for (let index = from; index < line.length; index += 1) {
    const char = line.charAt(index);
    if (char === "#" && index > from && /\s/.test(line.charAt(index - 1))) return -1;
    if (char === ":" && (index + 1 === line.length || /\s/.test(line.charAt(index + 1)))) {
      return index > from ? index : -1;
    }
  }
  return -1;
}

function scanYamlLine(line: string, push: Push): void {
  const indent = /^[ \t]*/.exec(line)?.[0] ?? "";
  push("plain", indent);
  let index = indent.length;
  if (line.charAt(index) === "#") {
    push("comment", line.slice(index));
    return;
  }
  if (index === 0 && (line.startsWith("---") || line.startsWith("..."))) {
    push("punct", line.slice(0, 3));
    pushYamlValue(line.slice(3), push);
    return;
  }
  for (;;) {
    const dash = /^-(?:[ \t]+|$)/.exec(line.slice(index, index + 8));
    if (dash === null) break;
    push("punct", "-");
    push("plain", dash[0].slice(1));
    index += dash[0].length;
  }
  const keyEnd = yamlKeyEnd(line, index);
  if (keyEnd !== -1) {
    const key = line.slice(index, keyEnd);
    const trimmed = key.trimEnd();
    push("attr", trimmed);
    push("plain", key.slice(trimmed.length));
    push("punct", ":");
    index = keyEnd + 1;
  }
  pushYamlValue(line.slice(index), push);
}

function scanLines(code: string, push: Push, scanLine: (line: string, push: Push) => void): void {
  let index = 0;
  while (index <= code.length) {
    const end = lineEnd(code, index);
    scanLine(code.slice(index, end), push);
    if (end === code.length) break;
    push("plain", "\n");
    index = end + 1;
  }
}

function scanDiffLine(line: string, push: Push): void {
  if (/^(?:diff |index |\+\+\+ |--- |\+\+\+$|---$)/.test(line)) push("comment", line);
  else if (line.startsWith("@@")) push("keyword", line);
  else if (line.startsWith("+")) push("inserted", line);
  else if (line.startsWith("-")) push("deleted", line);
  else push("plain", line);
}

const SCANNERS: Readonly<Record<CodeLanguage, (code: string, push: Push) => void>> = {
  script: (code, push) => {
    scanScript(code, push, false);
  },
  jsx: (code, push) => {
    scanScript(code, push, true);
  },
  json: scanJson,
  css: scanCss,
  markup: scanMarkup,
  shell: scanShell,
  sql: scanSql,
  python: scanPython,
  yaml: (code, push) => {
    scanLines(code, push, scanYamlLine);
  },
  diff: (code, push) => {
    scanLines(code, push, scanDiffLine);
  },
};

export function highlight(code: string, lang: string | null): CodeToken[] {
  const language = codeLanguage(lang);
  if (language === null) return [{ kind: "plain", text: code }];
  const tokens: CodeToken[] = [];
  const push: Push = (kind, text) => {
    if (text === "") return;
    const last = tokens.at(-1);
    if (last?.kind === kind) last.text += text;
    else tokens.push({ kind, text });
  };
  SCANNERS[language](code, push);
  return tokens;
}
