import { type CheckContext, type Location, type PageView } from "../checker/context";
import { type HtmlElement } from "../html/document";

export interface TextRegion {
  location: Location;
  label: string;
  text: string;
  hasFields: boolean;
  origin: "spec" | "output" | "data";
}

const ATTRIBUTE_TEXTS: ReadonlySet<string> = new Set([
  "alt",
  "title",
  "placeholder",
  "aria-label",
  "aria-description",
  "label",
]);

function attributeTexts(page: PageView, root: HtmlElement): string[] {
  const texts: string[] = [];
  const list = page.scan.attributed;
  let low = 0;
  let high = list.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if ((list[middle]?.index ?? Number.POSITIVE_INFINITY) < root.index) low = middle + 1;
    else high = middle;
  }
  for (let at = low; at < list.length; at += 1) {
    const element = list[at];
    if (element === undefined || element.index > root.end) break;
    for (const attr of element.attrs)
      if (ATTRIBUTE_TEXTS.has(attr.name) && attr.value.trim() !== "") texts.push(attr.value);
    if (element.name === "input" || element.name === "button" || element.name === "option") {
      const value = page.doc.attr(element, "value");
      if (value !== null && value.trim() !== "") texts.push(value);
    }
    if (element.name === "meta") {
      const content = page.doc.attr(element, "content");
      const name = (
        page.doc.attr(element, "name") ??
        page.doc.attr(element, "property") ??
        ""
      ).toLowerCase();
      if (content !== null && /description|title|og:|twitter:/.test(name)) texts.push(content);
    }
  }
  return texts;
}

function jsonStrings(value: unknown, into: string[], budget: { left: number }): void {
  if (budget.left <= 0) return;
  if (typeof value === "string") {
    into.push(value);
    budget.left -= value.length;
  } else if (Array.isArray(value)) for (const item of value) jsonStrings(item, into, budget);
  else if (value !== null && typeof value === "object")
    for (const [key, item] of Object.entries(value)) {
      into.push(key);
      jsonStrings(item, into, budget);
    }
}

export function dataText(raw: string): string {
  try {
    const strings: string[] = [];
    jsonStrings(JSON.parse(raw), strings, { left: 2_000_000 });
    return strings.join("\n");
  } catch {
    return raw;
  }
}

function hasControls(page: PageView, element: HtmlElement): boolean {
  return page.scan.controls.some(
    (control) =>
      control.firstToken >= element.firstToken && control.firstToken <= element.lastToken,
  );
}

export function outputRegions(context: CheckContext, page: PageView): TextRegion[] {
  const { doc } = page;
  const regions: TextRegion[] = [];
  const blockElements = doc.elements.filter((element) => element.block === element.index);
  const pageLocation: Location = page.pageId === null ? {} : { pageId: page.pageId };
  const pageHasFields = page.scan.controls.some((control) => control.name !== "button");
  for (const element of blockElements) {
    const location = context.locate(page, element);
    regions.push({
      location,
      label: context.describe(location),
      text: [doc.textOf(element, { withAlt: true }), ...attributeTexts(page, element)].join("\n"),
      hasFields: hasControls(page, element),
      origin: "output",
    });
  }
  const head = doc.byName("head")[0];
  if (head !== undefined)
    regions.push({
      location: pageLocation,
      label: `The title and description of page ${page.urlPath ?? page.file}`,
      text: [doc.textOf(head), ...attributeTexts(page, head)].join("\n"),
      hasFields: pageHasFields,
      origin: "output",
    });
  const body = doc.byName("body")[0];
  if (body !== undefined && blockElements.length === 0)
    regions.push({
      location: pageLocation,
      label: `On page ${page.urlPath ?? page.file}`,
      text: [doc.textOf(body, { withAlt: true }), ...attributeTexts(page, body)].join("\n"),
      hasFields: pageHasFields,
      origin: "output",
    });
  else if (body !== undefined) {
    const outside: string[] = [];
    for (let index = body.firstToken; index <= body.lastToken; index += 1) {
      const token = doc.tokens[index];
      if (token?.kind !== "text" || token.raw) continue;
      const owner = doc.elements[doc.tokenElement[index] ?? -1];
      if (owner !== undefined && owner.block !== -1) continue;
      if (owner !== undefined && (owner.name === "script" || owner.name === "style")) continue;
      outside.push(token.text);
    }
    const text = outside.join(" ").trim();
    if (text !== "")
      regions.push({
        location: pageLocation,
        label: `On page ${page.urlPath ?? page.file}`,
        text,
        hasFields: pageHasFields,
        origin: "output",
      });
  }
  for (const script of page.scan.scripts)
    if (!script.executable && script.inline.trim() !== "")
      regions.push({
        location: context.locate(page, script.element),
        label: `The data embedded in page ${page.urlPath ?? page.file}`,
        text: dataText(script.inline),
        hasFields: false,
        origin: "data",
      });
  return regions;
}

export function specRegions(context: CheckContext): TextRegion[] {
  const regions: TextRegion[] = [];
  const byBlock = new Map<string, string[]>();
  for (const text of context.slotTexts) {
    const key = `${text.pageId}/${text.blockId}`;
    const list = byBlock.get(key);
    if (list === undefined) byBlock.set(key, [text.text]);
    else list.push(text.text);
  }
  for (const view of context.blocks) {
    const location = { pageId: view.page.id, blockId: view.block.id };
    const items = Object.values(view.block.slots).flatMap((value) =>
      Array.isArray(value) ? value : [],
    );
    regions.push({
      location,
      label: context.describe(location),
      text: (byBlock.get(`${view.page.id}/${view.block.id}`) ?? []).join("\n"),
      hasFields: items.some(
        (item) => typeof item.label === "string" && ("type" in item || "name" in item),
      ),
      origin: "spec",
    });
  }
  const formPages = new Set(
    regions.filter((region) => region.hasFields).map((region) => region.location.pageId),
  );
  for (const text of context.looseTexts)
    regions.push({
      location: text.pageId === undefined ? {} : { pageId: text.pageId },
      label: `${text.where[0]?.toUpperCase() ?? ""}${text.where.slice(1)}`,
      text: text.text,
      hasFields: text.pageId === undefined ? formPages.size > 0 : formPages.has(text.pageId),
      origin: text.origin === "dataset" ? "data" : "spec",
    });
  return regions;
}
