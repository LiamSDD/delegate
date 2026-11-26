import { KIT_COPY } from "../../runtime/copy";
import {
  cellLabel,
  cellNumber,
  chartSeries,
  chartSvg,
  seriesTable,
  aggregateValues,
} from "../chart";
import {
  type BlockView,
  boundDataset,
  itemText,
  slotItems,
  slotNumber,
  slotText,
} from "../context";
import { html, type SafeHtml } from "../html";
import { formatNumber } from "../numbers";
import { heading, section, sectionHead, wrap } from "../parts";

function missing(view: BlockView): SafeHtml {
  return section(
    view,
    wrap(
      html`${sectionHead(view)}
        <p class="k-empty">The data for this block is not available.</p>`,
    ),
  );
}

export function renderChart(view: BlockView): SafeHtml {
  const bound = boundDataset(view);
  if (bound === undefined) return missing(view);
  const x = slotText(view, "x");
  const y = slotText(view, "y");
  const variant = view.block.variant ?? "bar";
  const xColumn = bound.table.columns.find((column) => column.id === x);
  const ordered = variant === "line" || xColumn?.type === "date" || xColumn?.type === "number";
  const series = chartSeries({
    table: bound.table,
    x,
    y: y === "" ? null : y,
    aggregate: slotText(view, "aggregate") || "sum",
    limit: slotNumber(view, "limit") ?? 12,
    ordered,
  });
  if (series === null) return missing(view);
  const title = slotText(view, "heading");
  const caption = slotText(view, "caption");
  const ids = { title: `${view.block.id}_ct`, desc: `${view.block.id}_cd` };
  return section(
    view,
    wrap(
      html`${sectionHead(view, { intro: "" })}
        <figure class="k-chart">
          ${chartSvg(series, variant, ids, title)}
          <figcaption>
            ${caption === "" ? null : html`<span>${caption}</span>`}<span class="k-meta"
              >${bound.dataset.name} · ${formatNumber(series.total)} rows ·
              ${KIT_COPY.dataNote}</span
            >
          </figcaption>
          <details class="k-chart-data">
            <summary>${KIT_COPY.showData}</summary>
            ${seriesTable(series)}
          </details>
        </figure>`,
    ),
  );
}

export function renderDataTable(view: BlockView): SafeHtml {
  const bound = boundDataset(view);
  if (bound === undefined) return missing(view);
  const limit = Math.max(5, Math.min(100, Math.floor(slotNumber(view, "rowLimit") ?? 25)));
  const { columns, rows } = bound.table;
  const shown = rows.slice(0, limit);
  const caption = slotText(view, "caption");
  const searchId = `${view.block.id}_q`;
  const numeric = columns.map((column) => column.type === "number");
  const head = columns.map(
    (column, index) =>
      html`<th
        scope="col"
        ${numeric[index] === true ? html` class="k-num"` : null}
        aria-sort="none"
      >
        <button type="button" class="k-sort" data-kit-sort="${index}">${column.label}</button>
      </th>`,
  );
  const body = shown.map(
    (row) =>
      html`<tr>
        ${row.map((cell, index) => {
          const value = cellNumber(cell);
          return numeric[index] === true && value !== null
            ? html`<td class="k-num">${formatNumber(value)}</td>`
            : html`<td>${cell === null ? "" : cellLabel(cell)}</td>`;
        })}
      </tr>`,
  );
  return section(
    view,
    wrap(
      html`${sectionHead(view, { intro: caption })}
        <div class="k-table-tools" data-kit-table-tools hidden>
          <label class="k-visually-hidden" for="${searchId}">${KIT_COPY.searchRows}</label
          ><input
            class="k-input k-input--search"
            type="search"
            id="${searchId}"
            data-kit-table-search
          />
        </div>
        <div class="k-table-scroll" data-kit-table>
          <table
            class="k-table${
              (view.block.variant ?? "striped") === "compact"
                ? " k-table--compact"
                : " k-table--striped"
            }"
          >
            <thead>
              <tr>
                ${head}
              </tr>
            </thead>
            <tbody>
              ${body}
            </tbody>
          </table>
        </div>
        <p class="k-meta k-table-note">
          ${KIT_COPY.showingRows
            .replace("{shown}", formatNumber(shown.length))
            .replace("{total}", formatNumber(rows.length))}
        </p>
        <p class="k-empty" data-kit-no-matches hidden>${KIT_COPY.noMatches}</p>`,
    ),
  );
}

export function renderKpis(view: BlockView): SafeHtml {
  const bound = boundDataset(view);
  if (bound === undefined) return missing(view);
  const { columns, rows } = bound.table;
  const items = slotItems(view, "items").map((item) => {
    const index = columns.findIndex((column) => column.id === itemText(item, "field"));
    const column = columns[index];
    const aggregate = itemText(item, "aggregate") || "sum";
    const values =
      index < 0
        ? []
        : rows.flatMap((row) => {
            const value = cellNumber(row[index]);
            return value === null ? [] : [value];
          });
    const result = aggregateValues(values, rows.length, aggregate);
    const given = itemText(item, "label");
    const label = given !== "" ? given : (column?.label ?? "");
    return html`<div class="k-kpi">
      <dt>${label}</dt>
      <dd>${result === null ? "—" : formatNumber(result, itemText(item, "format") || "number")}</dd>
    </div>`;
  });
  const title = slotText(view, "heading");
  return section(
    view,
    wrap(
      html`${title === "" ? null : heading(view, title)}
        <dl class="k-kpis">${items}</dl>
        <p class="k-meta">${bound.dataset.name} · ${formatNumber(rows.length)} rows</p>`,
    ),
  );
}
