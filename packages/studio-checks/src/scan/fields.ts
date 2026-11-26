import { type CheckContext, type Location, type PageView } from "../checker/context";
import { type HtmlElement } from "../html/document";
import { foldText } from "../text/fold";
import {
  autocompleteKind,
  classifyFieldLabel,
  findSensitiveRequest,
  type FieldKind,
} from "../text/terms";

export interface SensitiveField {
  kind: FieldKind;
  term: string;
  where: string;
  location: Location;
  how: "input type" | "autocomplete" | "label" | "nearby text" | "list field";
}

const IGNORED_INPUT_TYPES: ReadonlySet<string> = new Set([
  "hidden",
  "submit",
  "reset",
  "button",
  "image",
]);

export function words(identifier: string): string {
  return identifier.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/[_\-.[\]]+/g, " ");
}

function controlLabel(page: PageView, element: HtmlElement): string {
  const { doc } = page;
  const parts: string[] = [];
  const add = (value: string | null) => {
    if (value !== null && value.trim() !== "") parts.push(value);
  };
  add(doc.attr(element, "aria-label"));
  add(doc.attr(element, "placeholder"));
  add(doc.attr(element, "title"));
  const name = doc.attr(element, "name");
  const id = doc.attr(element, "id");
  if (name !== null) add(words(name));
  if (id !== null) {
    add(words(id));
    for (const label of doc.byName("label"))
      if (doc.attr(label, "for") === id) add(doc.textOf(label));
  }
  const labelledby = doc.attr(element, "aria-labelledby");
  if (labelledby !== null)
    for (const ref of labelledby.split(/\s+/)) {
      const target = doc.elements[doc.ids.get(ref) ?? -1];
      if (target !== undefined) add(doc.textOf(target));
    }
  const wrapping = doc.ancestor(element, new Set(["label"]));
  if (wrapping !== null) add(doc.textOf(wrapping));
  return parts.join(" · ");
}

export function outputSensitiveFields(context: CheckContext, page: PageView): SensitiveField[] {
  const { doc, scan } = page;
  const found: SensitiveField[] = [];
  const regions = new Set<number>();
  for (const element of scan.controls) {
    if (element.name === "button") continue;
    const type = (doc.attr(element, "type") ?? "text").toLowerCase();
    if (element.name === "input" && IGNORED_INPUT_TYPES.has(type)) continue;
    const location = context.locate(page, element);
    const label = controlLabel(page, element);
    const where = `${context.describe(location)}, the field ${label === "" ? `<${element.name}>` : `"${label.slice(0, 60)}"`}`;
    const region = doc.ancestor(element, new Set(["form"])) ?? doc.elements[element.block];
    if (region !== undefined) regions.add(region.index);
    if (type === "password") {
      found.push({ kind: "credential", term: "password", where, location, how: "input type" });
      continue;
    }
    const auto = autocompleteKind(doc.attr(element, "autocomplete"));
    if (auto !== null) {
      found.push({
        kind: auto,
        term: doc.attr(element, "autocomplete") ?? "",
        where,
        location,
        how: "autocomplete",
      });
      continue;
    }
    const match = classifyFieldLabel(label);
    if (match !== null)
      found.push({ kind: match.kind, term: match.term, where, location, how: "label" });
  }
  for (const form of scan.forms) regions.add(form.index);
  for (const index of regions) {
    const region = doc.elements[index];
    if (region === undefined) continue;
    const request = findSensitiveRequest(foldText(doc.textOf(region)));
    if (request === null) continue;
    const kind = classifyFieldLabel(request)?.kind ?? "credential";
    const location = context.locate(page, region);
    found.push({
      kind,
      term: request,
      where: `${context.describe(location)}, the text beside a form`,
      location,
      how: "nearby text",
    });
  }
  return found;
}

function isFieldItem(item: Record<string, unknown>): boolean {
  return (
    typeof item.label === "string" &&
    ("type" in item || "name" in item || "placeholder" in item || "required" in item)
  );
}

export function specSensitiveFields(context: CheckContext): SensitiveField[] {
  const found: SensitiveField[] = [];
  for (const view of context.blocks) {
    const location = { pageId: view.page.id, blockId: view.block.id };
    let hasFields = view.definition?.family === "form";
    for (const value of Object.values(view.block.slots)) {
      if (!Array.isArray(value)) continue;
      for (const item of value) {
        if (!isFieldItem(item)) continue;
        hasFields = true;
        const label = [item.label, item.placeholder, item.name]
          .filter((part) => typeof part === "string")
          .join(" · ");
        if (item.type === "password") {
          found.push({
            kind: "credential",
            term: "password",
            where: `${context.describe(location)}, the field "${label.slice(0, 60)}"`,
            location,
            how: "input type",
          });
          continue;
        }
        const match = classifyFieldLabel(label);
        if (match !== null)
          found.push({
            kind: match.kind,
            term: match.term,
            where: `${context.describe(location)}, the field "${label.slice(0, 60)}"`,
            location,
            how: "list field",
          });
      }
    }
    if (!hasFields) continue;
    const text = context.slotTexts
      .filter((slot) => slot.pageId === view.page.id && slot.blockId === view.block.id)
      .map((slot) => slot.text)
      .join(" \n ");
    const request = findSensitiveRequest(foldText(text));
    if (request !== null)
      found.push({
        kind: classifyFieldLabel(request)?.kind ?? "credential",
        term: request,
        where: `${context.describe(location)}, the text of a form`,
        location,
        how: "nearby text",
      });
  }
  for (const collection of context.spec.collections)
    for (const field of collection.fields) {
      const match = classifyFieldLabel(field.label);
      if (match !== null)
        found.push({
          kind: match.kind,
          term: match.term,
          where: `The ${collection.name} list, its field "${field.label}"`,
          location: {},
          how: "list field",
        });
    }
  return found;
}

export const FIELD_KIND_WORDS: Readonly<Record<FieldKind, string>> = {
  credential: "a password or other sign-in secret",
  payment: "card or bank details",
  identity: "an identity number",
  "one-time-code": "a one-time or verification code",
};
