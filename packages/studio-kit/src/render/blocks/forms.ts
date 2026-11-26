import { type SlotItem } from "@delegate/studio";

import {
  type BlockView,
  fieldId,
  itemBoolean,
  itemText,
  resolveLink,
  slotBoolean,
  slotItems,
  slotText,
} from "../context";
import { html, type SafeHtml } from "../html";
import { icon } from "../icons";
import { prose, section, sectionHead, wrap } from "../parts";

export interface FieldSpec {
  id: string;
  name: string;
  label: string;
  kind: string;
  required: boolean;
  options: string[];
  help: string;
}

const AUTOCOMPLETE: readonly (readonly [RegExp, string])[] = [
  [/\b(?:e-?mail)\b/i, "email"],
  [/\b(?:phone|mobile|telephone)\b/i, "tel"],
  [/\b(?:full name|your name|name)\b/i, "name"],
  [/\b(?:postcode|post code|zip)\b/i, "postal-code"],
  [/\b(?:company|organisation|organization)\b/i, "organization"],
];

function autocompleteFor(field: FieldSpec): string | null {
  if (field.kind === "email") return "email";
  if (field.kind === "tel") return "tel";
  if (field.kind !== "text") return null;
  return AUTOCOMPLETE.find(([pattern]) => pattern.test(field.label))?.[1] ?? null;
}

export function splitOptions(text: string): string[] {
  const seen = new Set<string>();
  return text
    .split(",")
    .map((value) => value.trim().slice(0, 60))
    .filter((value) => {
      if (value === "" || seen.has(value)) return false;
      seen.add(value);
      return true;
    })
    .slice(0, 12);
}

export function fieldFromItem(
  view: BlockView,
  item: SlotItem,
  index: number,
  prefix = "f",
): FieldSpec {
  return {
    id: fieldId(view, `${prefix}${String(index + 1)}`),
    name: `${prefix}${String(index + 1)}`,
    label: itemText(item, "label"),
    kind: itemText(item, "type") || "text",
    required: itemBoolean(item, "required"),
    options: splitOptions(itemText(item, "options")),
    help: itemText(item, "help"),
  };
}

function control(field: FieldSpec, describedBy: string): SafeHtml {
  const required = field.required ? html` required aria-required="true"` : null;
  const auto = autocompleteFor(field);
  const autoAttr = auto === null ? null : html` autocomplete="${auto}"`;
  switch (field.kind) {
    case "longtext":
      return html`<textarea
        class="k-input"
        id="${field.id}"
        name="${field.name}"
        rows="4"
        maxlength="2000"
        aria-describedby="${describedBy}"
        ${required}
      ></textarea>`;
    case "select":
      return html`<select
        class="k-input"
        id="${field.id}"
        name="${field.name}"
        aria-describedby="${describedBy}"
        ${required}
      >
        <option value="">Choose…</option>
        ${field.options.map((option) => html`<option>${option}</option>`)}
      </select>`;
    case "checkbox":
      return html`<input
        class="k-check"
        type="checkbox"
        id="${field.id}"
        name="${field.name}"
        aria-describedby="${describedBy}"
        ${required}
      />`;
    case "number":
      return html`<input
        class="k-input"
        type="text"
        inputmode="decimal"
        id="${field.id}"
        name="${field.name}"
        data-kit-type="number"
        aria-describedby="${describedBy}"
        ${required}
      />`;
    case "email":
    case "tel":
    case "date":
    case "time":
      return html`<input
        class="k-input"
        type="${field.kind}"
        id="${field.id}"
        name="${field.name}"
        aria-describedby="${describedBy}"
        ${autoAttr}${required}
      />`;
    default:
      return html`<input
        class="k-input"
        type="text"
        id="${field.id}"
        name="${field.name}"
        maxlength="400"
        aria-describedby="${describedBy}"
        ${autoAttr}${required}
      />`;
  }
}

export function renderField(field: FieldSpec): SafeHtml {
  const helpId = `${field.id}_help`;
  const errorId = `${field.id}_err`;
  const describedBy = field.help === "" ? errorId : `${helpId} ${errorId}`;
  const marker = field.required ? html`<span class="k-req" aria-hidden="true">*</span>` : null;
  const help = field.help === "" ? null : html`<p class="k-help" id="${helpId}">${field.help}</p>`;
  const error = html`<p class="k-field-error" id="${errorId}" hidden></p>`;
  if (field.kind === "checkbox")
    return html`<div class="k-field k-field--check">
      ${control(field, describedBy)}<label for="${field.id}">${field.label}${marker}</label
      >${help}${error}
    </div>`;
  return html`<div class="k-field">
    <label for="${field.id}">${field.label}${marker}</label
    >${help}${control(field, describedBy)}${error}
  </div>`;
}

function recipientLine(view: BlockView): SafeHtml | null {
  const raw = slotText(view, "recipient");
  const link = resolveLink(view.ctx, raw);
  if (link?.kind !== "mailto") return null;
  const address = link.href.slice(7);
  return html`<p class="k-form-alt">
    ${icon("mail")}<span
      >Prefer e-mail? Write to
      <a
        class="k-link"
        href="${link.href}"
        rel="noopener noreferrer"
        data-kit-link="external"
        data-kit-recipient
        >${address}</a
      ></span
    >
  </p>`;
}

function formShell(
  view: BlockView,
  kind: string,
  fields: readonly SafeHtml[],
  submitLabel: string,
  after: SafeHtml | null = null,
): SafeHtml {
  return html`<form
    class="k-form"
    method="dialog"
    novalidate
    data-kit-form="${kind}"
    aria-labelledby="${view.block.id}_h"
  >
    ${fields}
    <div class="k-form-foot">
      <button class="k-btn" type="submit"><span>${submitLabel}</span></button>
    </div>
    <p class="k-form-status" role="status" aria-live="polite"></p>
    ${recipientLine(view)}${after}
  </form>`;
}

export function renderContactForm(view: BlockView): SafeHtml {
  const fields = slotItems(view, "fields").map((item, index) =>
    renderField(fieldFromItem(view, item, index)),
  );
  const variant = view.block.variant ?? "stacked";
  return section(
    view,
    wrap(
      html`<div class="k-form-layout k-form-layout--${variant}">
        ${sectionHead(view)}
        <div class="k-form-panel">
          ${formShell(view, "message", fields, slotText(view, "submitLabel"))}
        </div>
      </div>`,
    ),
  );
}

export function renderBookingForm(view: BlockView): SafeHtml {
  const services = slotItems(view, "services")
    .map((item) => itemText(item, "name"))
    .filter((name) => name !== "");
  const fields: FieldSpec[] = [
    {
      id: fieldId(view, "name"),
      name: "name",
      label: "Your name",
      kind: "text",
      required: true,
      options: [],
      help: "",
    },
    {
      id: fieldId(view, "email"),
      name: "email",
      label: "E-mail",
      kind: "email",
      required: true,
      options: [],
      help: "",
    },
  ];
  if (services.length > 0)
    fields.push({
      id: fieldId(view, "service"),
      name: "service",
      label: "What would you like to book?",
      kind: "select",
      required: true,
      options: services,
      help: "",
    });
  fields.push({
    id: fieldId(view, "day"),
    name: "day",
    label: "Preferred day",
    kind: "date",
    required: true,
    options: [],
    help: "",
  });
  if (slotBoolean(view, "askTime"))
    fields.push({
      id: fieldId(view, "time"),
      name: "time",
      label: "Preferred time",
      kind: "select",
      required: false,
      options: ["Morning", "Midday", "Afternoon", "Evening"],
      help: "",
    });
  slotItems(view, "extra").forEach((item, index) =>
    fields.push(fieldFromItem(view, item, index, "x")),
  );
  fields.push({
    id: fieldId(view, "notes"),
    name: "notes",
    label: "Anything else we should know?",
    kind: "longtext",
    required: false,
    options: [],
    help: "",
  });
  const note = slotText(view, "note");
  const variant = view.block.variant ?? "stacked";
  return section(
    view,
    wrap(
      html`<div class="k-form-layout k-form-layout--${variant}">
        <div>
          ${sectionHead(view)}${note === "" ? null : html`<div class="k-form-note">${icon("info")}${prose(note)}</div>`}
        </div>
        <div class="k-form-panel">
          ${formShell(view, "booking", fields.map(renderField), slotText(view, "submitLabel"))}
        </div>
      </div>`,
    ),
  );
}

export function renderSignup(view: BlockView): SafeHtml {
  const field: FieldSpec = {
    id: fieldId(view, "email"),
    name: "email",
    label: "E-mail address",
    kind: "email",
    required: true,
    options: [],
    help: "",
  };
  const body = slotText(view, "body");
  const note = slotText(view, "note");
  return section(
    view,
    wrap(
      html`<div class="k-signup">
        <div class="k-signup-copy">
          <h2 class="k-h2" id="${view.block.id}_h">${slotText(view, "heading")}</h2>
          ${body === "" ? null : html`<p class="k-lead">${body}</p>`}
        </div>
        <div>
          ${formShell(view, "signup", [renderField(field)], slotText(view, "buttonLabel"))}${
            note === "" ? null : html`<p class="k-smallprint">${note}</p>`
          }
        </div>
      </div>`,
    ),
  );
}

export function renderIntakeForm(view: BlockView): SafeHtml {
  const questions = slotItems(view, "questions");
  const groups: { title: string; fields: SafeHtml[] }[] = [];
  questions.forEach((item, index) => {
    const title = itemText(item, "section");
    const last = groups[groups.length - 1];
    const rendered = renderField(fieldFromItem(view, item, index, "q"));
    if (last !== undefined && (title === "" || title === last.title)) last.fields.push(rendered);
    else groups.push({ title, fields: [rendered] });
  });
  const stepped = (view.block.variant ?? "steps") === "steps" && groups.length > 1;
  const fieldsets = groups.map(
    (group, index) =>
      html`<fieldset class="k-fieldset" ${stepped ? html` data-kit-step="${index + 1}"` : null}>
        <legend>
          <span class="k-step-count">${index + 1} / ${groups.length}</span>${
            group.title === "" ? null : html` <span>${group.title}</span>`
          }
        </legend>
        ${group.fields}
      </fieldset>`,
  );
  return section(
    view,
    wrap(
      html`<div class="k-form-layout k-form-layout--stacked">
        ${sectionHead(view)}
        <div class="k-form-panel">
          ${formShell(
            view,
            stepped ? "steps" : "message",
            fieldsets,
            slotText(view, "submitLabel"),
          )}
        </div>
      </div>`,
      "k-wrap--narrow",
    ),
  );
}
