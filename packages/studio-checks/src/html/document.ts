import {
  attribute,
  tokenizeHtml,
  VOID_ELEMENTS,
  type HtmlAttribute,
  type HtmlToken,
  type HtmlTokenError,
} from "./tokenizer";

export interface HtmlElement {
  index: number;
  name: string;
  attrs: HtmlAttribute[];
  parent: number;
  block: number;
  firstToken: number;
  lastToken: number;
  foreign: boolean;
  start: number;
  end: number;
}

export interface HtmlDocument {
  source: string;
  tokens: HtmlToken[];
  elements: HtmlElement[];
  tokenElement: Int32Array;
  errors: HtmlTokenError[];
  ids: Map<string, number>;
  duplicateIds: string[];
  attr(element: HtmlElement, name: string): string | null;
  textOf(element: HtmlElement, options?: { withAlt?: boolean }): string;
  ancestor(element: HtmlElement, names: ReadonlySet<string>): HtmlElement | null;
  byName(name: string): HtmlElement[];
  children(element: HtmlElement): HtmlElement[];
}

const NESTING_FORBIDDEN: Readonly<Record<string, ReadonlySet<string>>> = {
  a: new Set(["a"]),
  button: new Set(["a", "button"]),
  form: new Set(["form"]),
  label: new Set(["label"]),
};

const INLINE_ELEMENTS: ReadonlySet<string> = new Set([
  "a",
  "abbr",
  "b",
  "bdi",
  "bdo",
  "cite",
  "code",
  "data",
  "del",
  "dfn",
  "em",
  "i",
  "ins",
  "kbd",
  "mark",
  "q",
  "s",
  "samp",
  "small",
  "span",
  "strong",
  "sub",
  "sup",
  "time",
  "u",
  "var",
  "font",
  "tspan",
]);

const SKIPPED_TEXT_PARENTS: ReadonlySet<string> = new Set(["script", "style", "template"]);

export function collapseWhitespace(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

export function parseHtmlDocument(source: string): HtmlDocument {
  const { tokens, errors } = tokenizeHtml(source);
  const elements: HtmlElement[] = [];
  const tokenElement = new Int32Array(tokens.length).fill(-1);
  const stack: number[] = [];
  const ids = new Map<string, number>();
  const duplicates = new Set<string>();
  const byName = new Map<string, HtmlElement[]>();
  let foreignDepth = 0;

  const top = () => stack[stack.length - 1] ?? -1;

  tokens.forEach((token, index) => {
    tokenElement[index] = top();
    if (token.kind === "start") {
      const parent = top();
      const parentElement = parent === -1 ? undefined : elements[parent];
      const foreign = foreignDepth > 0 || token.name === "svg" || token.name === "math";
      const element: HtmlElement = {
        index: elements.length,
        name: token.name,
        attrs: token.attrs,
        parent,
        block:
          attribute(token.attrs, "data-block") === null
            ? (parentElement?.block ?? -1)
            : elements.length,
        firstToken: index,
        lastToken: index,
        foreign,
        start: token.start,
        end: elements.length,
      };
      elements.push(element);
      const list = byName.get(token.name);
      if (list === undefined) byName.set(token.name, [element]);
      else list.push(element);
      const id = attribute(token.attrs, "id");
      if (id !== null && id !== "") {
        if (ids.has(id)) duplicates.add(id);
        else ids.set(id, element.index);
      }
      const forbidden = NESTING_FORBIDDEN[token.name];
      if (forbidden !== undefined)
        for (const open of stack) {
          const ancestor = elements[open];
          if (ancestor !== undefined && forbidden.has(ancestor.name)) {
            errors.push({
              message: `a <${token.name}> sits inside a <${ancestor.name}>, which browsers break apart`,
              offset: token.start,
            });
            break;
          }
        }
      if (VOID_ELEMENTS.has(token.name)) return;
      if (token.selfClosing && foreign) return;
      if (token.selfClosing)
        errors.push({
          message: `<${token.name}/> is not self-closing in HTML and swallows what follows`,
          offset: token.start,
        });
      if (token.name === "svg" || token.name === "math") foreignDepth += 1;
      stack.push(element.index);
      return;
    }
    if (token.kind !== "end") return;
    if (VOID_ELEMENTS.has(token.name)) {
      errors.push({
        message: `</${token.name}> closes an element that has no end`,
        offset: token.start,
      });
      return;
    }
    let at = stack.length - 1;
    while (at >= 0 && elements[stack[at] ?? -1]?.name !== token.name) at -= 1;
    if (at === -1) {
      errors.push({ message: `</${token.name}> has no matching opening tag`, offset: token.start });
      return;
    }
    if (at !== stack.length - 1) {
      const inner = elements[top()];
      errors.push({
        message: `</${token.name}> closes <${inner?.name ?? "?"}> before its own end tag`,
        offset: token.start,
      });
    }
    while (stack.length > at) {
      const closed = elements[stack.pop() ?? -1];
      if (closed === undefined) continue;
      closed.lastToken = index;
      closed.end = elements.length - 1;
      if ((closed.name === "svg" || closed.name === "math") && foreignDepth > 0) foreignDepth -= 1;
    }
  });
  for (const open of stack) {
    const element = elements[open];
    if (element === undefined) continue;
    element.lastToken = tokens.length - 1;
    element.end = elements.length - 1;
    errors.push({ message: `<${element.name}> is never closed`, offset: element.start });
  }

  const textCache = new Map<number, string>();
  const document: HtmlDocument = {
    source,
    tokens,
    elements,
    tokenElement,
    errors,
    ids,
    duplicateIds: [...duplicates],
    attr: (element, name) => attribute(element.attrs, name),
    textOf(element, options = {}) {
      const key = options.withAlt === true ? element.index + 0.5 : element.index;
      const cached = textCache.get(key);
      if (cached !== undefined) return cached;
      let out = "";
      let spaced = true;
      for (let index = element.firstToken; index <= element.lastToken; index += 1) {
        const token = tokens[index];
        if (token === undefined) continue;
        if (token.kind === "text") {
          if (token.raw) continue;
          const owner = elements[tokenElement[index] ?? -1];
          if (owner !== undefined && SKIPPED_TEXT_PARENTS.has(owner.name)) continue;
          out += token.text;
          spaced = false;
        } else if (token.kind === "start" || token.kind === "end") {
          if (!spaced && !INLINE_ELEMENTS.has(token.name)) {
            out += " ";
            spaced = true;
          }
          if (options.withAlt === true && token.kind === "start") {
            const alt =
              attribute(token.attrs, "alt") ??
              (token.name === "svg" ? attribute(token.attrs, "aria-label") : null);
            if (alt !== null) {
              out += ` ${alt} `;
              spaced = true;
            }
          }
        }
      }
      const text = collapseWhitespace(out);
      textCache.set(key, text);
      return text;
    },
    ancestor(element, names) {
      let current = element.parent;
      while (current !== -1) {
        const candidate = elements[current];
        if (candidate === undefined) return null;
        if (names.has(candidate.name)) return candidate;
        current = candidate.parent;
      }
      return null;
    },
    byName: (name) => byName.get(name) ?? [],
    children(element) {
      const children: HtmlElement[] = [];
      let index = element.index + 1;
      while (index <= element.end) {
        const child = elements[index];
        if (child === undefined) break;
        children.push(child);
        index = child.end + 1;
      }
      return children;
    },
  };
  return document;
}
