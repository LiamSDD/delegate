import { type Collection, type CollectionField } from "@delegate/studio";

import { type CoreRow } from "../../app/core";
import { evaluateExpression, type ExprValue } from "../../expr/expression";
import { KIT_COPY } from "../../runtime/copy";
import {
  type BlockView,
  boundCollection,
  fieldId,
  itemText,
  slotItems,
  slotText,
} from "../context";
import { html, type SafeHtml } from "../html";
import { icon } from "../icons";
import { formatNumber } from "../numbers";
import { heading, section, sectionHead, wrap } from "../parts";
import { type FieldSpec, renderField } from "./forms";

export function displayValue(
  field: Pick<CollectionField, "type">,
  value: ExprValue | undefined,
): string {
  if (value === null || value === undefined || value === "") return "—";
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (typeof value === "number") return formatNumber(value);
  return value;
}

function rowsOf(view: BlockView, collection: Collection): readonly CoreRow[] {
  return view.ctx.state[collection.id] ?? [];
}

function fieldById(collection: Collection, id: string): CollectionField | undefined {
  return collection.fields.find((field) => field.id === id);
}

function titleField(
  collection: Collection,
  view: BlockView,
  slot = "titleField",
): CollectionField | undefined {
  return (
    fieldById(collection, slotText(view, slot)) ??
    collection.fields.find((field) => field.type === "text") ??
    collection.fields[0]
  );
}

function editableFields(collection: Collection): CollectionField[] {
  return collection.fields.filter((field) => field.computed === undefined);
}

function fieldSpec(view: BlockView, field: CollectionField): FieldSpec {
  const kind =
    field.type === "boolean"
      ? "checkbox"
      : field.type === "select"
        ? "select"
        : field.type === "number"
          ? "number"
          : field.type === "date"
            ? "date"
            : "text";
  return {
    id: fieldId(view, `c_${field.id}`),
    name: field.id,
    label: field.label,
    kind,
    required: field.required === true && field.type !== "boolean",
    options: [...(field.options ?? [])],
    help: "",
  };
}

function rowForm(
  view: BlockView,
  collection: Collection,
  hidden: boolean,
  submitLabel: string,
  kind: string,
): SafeHtml {
  return html`<form
    class="k-app-form"
    method="dialog"
    novalidate
    data-kit-row-form="${kind}"
    ${hidden ? html` hidden` : null}
  >
    <div class="k-app-form-fields">
      ${editableFields(collection).map((field) => renderField(fieldSpec(view, field)))}
    </div>
    <div class="k-form-foot">
      <button class="k-btn" type="submit"><span>${submitLabel}</span></button>${
        kind === "row"
          ? html`<button class="k-btn k-btn--quiet" type="button" data-kit-cancel>
              <span>${KIT_COPY.cancel}</span>
            </button>`
          : null
      }
    </div>
  </form>`;
}

function appShell(
  view: BlockView,
  collection: Collection,
  kind: string,
  inner: SafeHtml,
  extra: SafeHtml | null = null,
): SafeHtml {
  return html`<div
    class="k-app k-app--${kind}"
    data-kit-app="${kind}"
    data-collection="${collection.id}"
    ${extra}
  >
    ${inner}
    <p class="k-form-status" role="status" aria-live="polite" data-kit-status></p>
  </div>`;
}

function missing(view: BlockView): SafeHtml {
  return section(
    view,
    wrap(
      html`${sectionHead(view)}
        <p class="k-empty">The collection for this block is missing.</p>`,
    ),
  );
}

function rowActions(title: string): SafeHtml {
  return html`<div class="k-row-actions">
    <button class="k-btn k-btn--quiet k-btn--small" type="button" data-kit-edit>
      ${KIT_COPY.edit}<span class="k-visually-hidden"> ${title}</span></button
    ><button class="k-btn k-btn--quiet k-btn--small" type="button" data-kit-delete>
      ${KIT_COPY.delete}<span class="k-visually-hidden"> ${title}</span>
    </button>
  </div>`;
}

function searchField(view: BlockView, label: string = KIT_COPY.search): SafeHtml {
  const id = fieldId(view, "search");
  return html`<div class="k-app-search">
    ${icon("search")}<label class="k-visually-hidden" for="${id}">${label}</label
    ><input class="k-input k-input--search" type="search" id="${id}" data-kit-search />
  </div>`;
}

function searchBar(view: BlockView, addLabel: string): SafeHtml {
  return html`<div class="k-app-bar">
    ${searchField(view)}<button class="k-btn k-btn--small" type="button" data-kit-add>
      ${icon("plus")}<span>${addLabel}</span>
    </button>
  </div>`;
}

export function renderRecords(view: BlockView): SafeHtml {
  const collection = boundCollection(view);
  if (collection === undefined) return missing(view);
  const rows = rowsOf(view, collection);
  const title = titleField(collection, view);
  const variant = view.block.variant ?? "table";
  const emptyText = slotText(view, "emptyText");
  const body =
    variant === "cards"
      ? html`<ul class="k-cards" role="list" data-kit-rows>
          ${rows.map(
            (row) =>
              html`<li class="k-record-card" data-row-id="${row.id}">
                <h3 class="k-h3">
                  ${displayValue(title ?? { type: "text" }, row.values[title?.id ?? ""])}
                </h3>
                <dl>
                  ${collection.fields
                    .filter((field) => field.id !== title?.id)
                    .map(
                      (field) =>
                        html`<div>
                          <dt>${field.label}</dt>
                          <dd>${displayValue(field, row.values[field.id])}</dd>
                        </div>`,
                    )}
                </dl>
                ${rowActions(displayValue({ type: "text" }, row.values[title?.id ?? ""]))}
              </li>`,
          )}
        </ul>`
      : html`<div class="k-table-scroll">
          <table class="k-table k-table--striped">
            <thead>
              <tr>
                ${collection.fields.map(
                  (field) =>
                    html`<th scope="col" ${field.type === "number" ? html` class="k-num"` : null}>
                      ${field.label}
                    </th>`,
                )}
                <th scope="col"><span class="k-visually-hidden">${KIT_COPY.edit}</span></th>
              </tr>
            </thead>
            <tbody data-kit-rows>
              ${rows.map(
                (row) =>
                  html`<tr data-row-id="${row.id}">
                    ${collection.fields.map(
                      (field) =>
                        html`<td${field.type === "number" ? html` class="k-num"` : null}>${displayValue(field, row.values[field.id])}</td>`,
                    )}
                    <td class="k-row-cell">
                      ${rowActions(displayValue({ type: "text" }, row.values[title?.id ?? ""]))}
                    </td>
                  </tr>`,
              )}
            </tbody>
          </table>
        </div>`;
  return section(
    view,
    wrap(
      html`${sectionHead(view)}${appShell(
        view,
        collection,
        "records",
        html`${searchBar(view, slotText(view, "addLabel"))}${rowForm(view, collection, true, KIT_COPY.save, "row")}${body}
          <p class="k-empty" data-kit-empty${rows.length === 0 ? null : html` hidden`}>
            ${emptyText}
          </p>
          <p class="k-empty" data-kit-no-matches hidden>${KIT_COPY.noMatches}</p>`,
        html` data-view="${variant}" data-title="${title?.id ?? ""}"`,
      )}`,
    ),
  );
}

export function renderBoard(view: BlockView): SafeHtml {
  const collection = boundCollection(view);
  if (collection === undefined) return missing(view);
  const group = fieldById(collection, slotText(view, "groupBy"));
  const title = titleField(collection, view);
  const options = [...(group?.options ?? [])];
  const rows = rowsOf(view, collection);
  const columns = [
    ...options.map((option, index) => ({ label: option, index })),
    { label: KIT_COPY.noGroup, index: -1 },
  ];
  const cards = (index: number) =>
    rows
      .filter((row) => {
        const value = group === undefined ? null : row.values[group.id];
        const position = typeof value === "string" ? options.indexOf(value) : -1;
        return position === index;
      })
      .map(
        (row) =>
          html`<li class="k-board-card" data-row-id="${row.id}">
            <p class="k-board-title">
              ${displayValue(title ?? { type: "text" }, row.values[title?.id ?? ""])}
            </p>
            ${collection.fields
              .filter(
                (field) =>
                  field.id !== title?.id &&
                  field.id !== group?.id &&
                  row.values[field.id] !== null &&
                  row.values[field.id] !== undefined,
              )
              .slice(0, 3)
              .map(
                (field) =>
                  html`<p class="k-meta">
                    ${field.label}: ${displayValue(field, row.values[field.id])}
                  </p>`,
              )}
          </li>`,
      );
  const board = html`<div class="k-board" data-kit-board>
    ${columns.map(({ label, index }) => {
      const list = cards(index);
      if (index === -1 && list.length === 0)
        return html`<section class="k-board-col" data-group-index="-1" hidden>
          <h3 class="k-board-head"><span>${label}</span><span class="k-count">0</span></h3>
          <ul role="list" data-kit-cards></ul>
        </section>`;
      return html`<section class="k-board-col" data-group-index="${index}">
        <h3 class="k-board-head">
          <span>${label}</span><span class="k-count">${list.length}</span>
        </h3>
        <ul role="list" data-kit-cards>
          ${list}
        </ul>
      </section>`;
    })}
  </div>`;
  return section(
    view,
    wrap(
      html`${sectionHead(view)}${appShell(
        view,
        collection,
        "board",
        html`${searchBar(view, KIT_COPY.add)}${rowForm(view, collection, true, KIT_COPY.save, "row")}${board}`,
        html` data-group="${group?.id ?? ""}" data-title="${title?.id ?? ""}"`,
      )}`,
    ),
  );
}

export function renderCalendar(view: BlockView): SafeHtml {
  const collection = boundCollection(view);
  if (collection === undefined) return missing(view);
  const date = fieldById(collection, slotText(view, "dateField"));
  const title = titleField(collection, view);
  const rows = [...rowsOf(view, collection)]
    .filter((row) => typeof row.values[date?.id ?? ""] === "string")
    .sort((a, b) =>
      String(a.values[date?.id ?? ""]).localeCompare(String(b.values[date?.id ?? ""])),
    );
  const agenda = html`<ol class="k-agenda" role="list" data-kit-rows>
    ${rows.map(
      (row) =>
        html`<li class="k-agenda-item" data-row-id="${row.id}">
          <span class="k-agenda-date">${String(row.values[date?.id ?? ""] ?? "")}</span
          ><span>${displayValue(title ?? { type: "text" }, row.values[title?.id ?? ""])}</span>
        </li>`,
    )}
  </ol>`;
  return section(
    view,
    wrap(
      html`${sectionHead(view)}${appShell(
        view,
        collection,
        "calendar",
        html`<div class="k-app-bar">
            <div class="k-month-nav" data-kit-month-nav hidden>
              <button class="k-icon-btn" type="button" data-kit-prev>
                ${icon("arrow-left")}<span class="k-visually-hidden"
                  >${KIT_COPY.previousMonth}</span
                >
              </button>
              <p class="k-month-title" data-kit-month-title></p>
              <button class="k-icon-btn" type="button" data-kit-next>
                ${icon("arrow-right")}<span class="k-visually-hidden">${KIT_COPY.nextMonth}</span>
              </button>
            </div>
            <button class="k-btn k-btn--small" type="button" data-kit-add>
              ${icon("plus")}<span>${KIT_COPY.add}</span>
            </button>
          </div>
          ${rowForm(view, collection, true, KIT_COPY.save, "row")}
          <div class="k-month" data-kit-month hidden></div>
          ${agenda}`,
        html` data-view="${view.block.variant ?? "month"}" data-date="${date?.id ?? ""}"
        data-title="${title?.id ?? ""}"`,
      )}`,
    ),
  );
}

export function renderChecklist(view: BlockView): SafeHtml {
  const collection = boundCollection(view);
  if (collection === undefined) return missing(view);
  const title = titleField(collection, view);
  const done = fieldById(collection, slotText(view, "doneField"));
  const rows = rowsOf(view, collection);
  const count = rows.filter((row) => row.values[done?.id ?? ""] === true).length;
  const items = rows.map((row) => {
    const id = fieldId(view, `r_${row.id}`);
    return html`<li class="k-check-item" data-row-id="${row.id}">
      <input
        class="k-check"
        type="checkbox"
        id="${id}"
        data-kit-toggle${row.values[done?.id ?? ""] === true ? html` checked` : null}
      /><label for="${id}"
        >${displayValue(title ?? { type: "text" }, row.values[title?.id ?? ""])}</label
      >
    </li>`;
  });
  return section(
    view,
    wrap(
      html`${sectionHead(view)}${appShell(
        view,
        collection,
        "checklist",
        html`<div class="k-progress-row">
            <p class="k-progress-text" data-kit-progress-text>
              <strong>${count}</strong> ${KIT_COPY.of} ${rows.length} ${KIT_COPY.done}
            </p>
            <progress
              class="k-progress"
              max="${Math.max(rows.length, 1)}"
              value="${count}"
              data-kit-progress
            ></progress>
          </div>
          <ul class="k-checklist" role="list" data-kit-rows>
            ${items}
          </ul>`,
        html` data-title="${title?.id ?? ""}" data-done="${done?.id ?? ""}"`,
      )}`,
    ),
  );
}

export function renderEntryForm(view: BlockView): SafeHtml {
  const collection = boundCollection(view);
  if (collection === undefined) return missing(view);
  return section(
    view,
    wrap(
      html`<div class="k-form-layout k-form-layout--stacked">
        ${sectionHead(view)}
        <div class="k-form-panel">
          ${appShell(
            view,
            collection,
            "entry",
            rowForm(view, collection, false, slotText(view, "submitLabel"), "entry"),
          )}<template data-kit-success>${slotText(view, "successText")}</template>
        </div>
      </div>`,
      "k-wrap--narrow",
    ),
  );
}

export function renderSummary(view: BlockView): SafeHtml {
  const collection = boundCollection(view);
  if (collection === undefined) return missing(view);
  const rows = rowsOf(view, collection);
  const empty: CoreRow = { id: "summary", values: {} };
  const items = slotItems(view, "items");
  const figures = items.map((item, index) => {
    const result = evaluateExpression(itemText(item, "expression"), rows[0] ?? empty, rows);
    const format = itemText(item, "format") || "number";
    const value = result.ok
      ? typeof result.value === "number"
        ? formatNumber(result.value, format)
        : displayValue({ type: "text" }, result.value)
      : "—";
    return html`<div class="k-kpi" data-kit-figure="${index}">
      <dt>${itemText(item, "label")}</dt>
      <dd data-kit-value>${value}</dd>
    </div>`;
  });
  const model = JSON.stringify(
    items.map((item) => ({
      expression: itemText(item, "expression"),
      format: itemText(item, "format") || "number",
    })),
  );
  const title = slotText(view, "heading");
  return section(
    view,
    wrap(
      html`${title === "" ? null : heading(view, title)}${appShell(
        view,
        collection,
        "summary",
        html`<dl class="k-kpis">${figures}</dl>
          <template data-kit-summary>${model}</template>`,
      )}`,
    ),
  );
}

export function renderDirectoryList(view: BlockView): SafeHtml {
  const collection = boundCollection(view);
  if (collection === undefined) return missing(view);
  const title = titleField(collection, view);
  const category = fieldById(collection, slotText(view, "categoryField"));
  const rows = rowsOf(view, collection);
  const filterId = fieldId(view, "filter");
  const categories =
    category?.options !== undefined && category.options.length > 0
      ? [...category.options]
      : [
          ...new Set(
            rows
              .map((row) => row.values[category?.id ?? ""])
              .filter((value): value is string => typeof value === "string"),
          ),
        ].sort();
  const filter =
    category === undefined
      ? null
      : html`<div class="k-app-filter">
          <label class="k-visually-hidden" for="${filterId}">${category.label}</label
          ><select class="k-input" id="${filterId}" data-kit-filter>
            <option value="">${KIT_COPY.filterAll}</option>
            ${categories.map((option) => html`<option>${option}</option>`)}
          </select>
        </div>`;
  const cards = rows.map(
    (row) =>
      html`<li class="k-dir-card" data-row-id="${row.id}">
        <article>
          ${
            category === undefined || row.values[category.id] === null
              ? null
              : html`<p class="k-chip">${displayValue(category, row.values[category.id])}</p>`
          }
          <h3 class="k-h3">
            ${displayValue(title ?? { type: "text" }, row.values[title?.id ?? ""])}
          </h3>
          <dl>
            ${collection.fields
              .filter(
                (field) =>
                  field.id !== title?.id &&
                  field.id !== category?.id &&
                  row.values[field.id] !== null &&
                  row.values[field.id] !== undefined,
              )
              .map(
                (field) =>
                  html`<div>
                    <dt>${field.label}</dt>
                    <dd>${displayValue(field, row.values[field.id])}</dd>
                  </div>`,
              )}
          </dl>
        </article>
      </li>`,
  );
  return section(
    view,
    wrap(
      html`${sectionHead(view)}${appShell(
        view,
        collection,
        "directory",
        html`<div class="k-app-bar">
            ${searchField(view, slotText(view, "searchLabel"))}${filter}
          </div>
          <ul class="k-dir" role="list" data-kit-rows>
            ${cards}
          </ul>
          <p class="k-empty" data-kit-no-matches hidden>${KIT_COPY.noMatches}</p>`,
        html` data-title="${title?.id ?? ""}" data-category="${category?.id ?? ""}"`,
      )}`,
    ),
  );
}

export function collectionModel(collection: Collection, rows: readonly CoreRow[]): SafeHtml {
  const model = {
    id: collection.id,
    name: collection.name,
    sample: collection.sample === true,
    fields: collection.fields.map((field) => ({
      id: field.id,
      label: field.label,
      type: field.type,
      required: field.required === true,
      options: field.options ?? [],
      computed: field.computed ?? null,
    })),
    rows,
  };
  return html`<template data-kit-model="${collection.id}">${JSON.stringify(model)}</template>`;
}
