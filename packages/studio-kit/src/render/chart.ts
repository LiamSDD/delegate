import { type DatasetCell, type DatasetTable } from "@delegate/studio";

import { html, type SafeHtml } from "./html";
import { formatCompact, formatNumber, niceStep, round2 } from "./numbers";

export interface ChartPoint {
  label: string;
  value: number;
}

export interface ChartSeries {
  points: ChartPoint[];
  xLabel: string;
  yLabel: string;
  aggregate: string;
  total: number;
}

export function cellLabel(cell: DatasetCell | undefined): string {
  if (cell === null || cell === undefined) return "(blank)";
  if (typeof cell === "number") return formatNumber(cell);
  if (typeof cell === "boolean") return cell ? "Yes" : "No";
  return cell.trim() === "" ? "(blank)" : cell;
}

export function cellNumber(cell: DatasetCell | undefined): number | null {
  return typeof cell === "number" && Number.isFinite(cell) ? cell : null;
}

export function aggregateValues(
  values: readonly number[],
  rows: number,
  aggregate: string,
): number | null {
  if (aggregate === "count") return rows;
  if (values.length === 0) return null;
  if (aggregate === "avg") return values.reduce((sum, value) => sum + value, 0) / values.length;
  if (aggregate === "min") return Math.min(...values);
  if (aggregate === "max") return Math.max(...values);
  return values.reduce((sum, value) => sum + value, 0);
}

interface Group {
  key: DatasetCell;
  label: string;
  values: number[];
  rows: number;
}

function compareKeys(a: DatasetCell, b: DatasetCell): number {
  if (typeof a === "number" && typeof b === "number") return a - b;
  const left = a === null ? "" : String(a);
  const right = b === null ? "" : String(b);
  return left < right ? -1 : left > right ? 1 : 0;
}

export function chartSeries(input: {
  table: DatasetTable;
  x: string;
  y: string | null;
  aggregate: string;
  limit: number;
  ordered: boolean;
}): ChartSeries | null {
  const xIndex = input.table.columns.findIndex((column) => column.id === input.x);
  const yIndex =
    input.y === null ? -1 : input.table.columns.findIndex((column) => column.id === input.y);
  const xColumn = input.table.columns[xIndex];
  if (xColumn === undefined) return null;
  const yColumn = yIndex < 0 ? undefined : input.table.columns[yIndex];
  const aggregate = yColumn === undefined ? "count" : input.aggregate;
  const groups = new Map<string, Group>();
  for (const row of input.table.rows) {
    const key = row[xIndex] ?? null;
    const label = cellLabel(key);
    const name = `${typeof key}:${String(key)}`;
    let group = groups.get(name);
    if (group === undefined) {
      group = { key, label, values: [], rows: 0 };
      groups.set(name, group);
    }
    group.rows += 1;
    const value = yIndex < 0 ? null : cellNumber(row[yIndex]);
    if (value !== null) group.values.push(value);
  }
  const list = [...groups.values()];
  if (input.ordered) list.sort((a, b) => compareKeys(a.key, b.key));
  const limit = Math.max(1, Math.min(60, Math.floor(input.limit)));
  let points: ChartPoint[];
  if (input.ordered && list.length > limit) {
    const size = Math.ceil(list.length / limit);
    points = [];
    for (let start = 0; start < list.length; start += size) {
      const bucket = list.slice(start, start + size);
      const first = bucket[0];
      const last = bucket[bucket.length - 1];
      const value = aggregateValues(
        bucket.flatMap((group) => group.values),
        bucket.reduce((sum, group) => sum + group.rows, 0),
        aggregate,
      );
      if (first === undefined || last === undefined || value === null) continue;
      points.push({
        label: first === last ? first.label : `${first.label} – ${last.label}`,
        value,
      });
    }
  } else {
    const valued = list.flatMap((group) => {
      const value = aggregateValues(group.values, group.rows, aggregate);
      return value === null ? [] : [{ label: group.label, value, group }];
    });
    if (!input.ordered && valued.length > limit) {
      const ranked = [...valued].sort((a, b) => b.value - a.value);
      const kept = new Set(ranked.slice(0, limit - 1).map((entry) => entry.group));
      const rest = valued.filter((entry) => !kept.has(entry.group));
      const restValue =
        aggregate === "sum" || aggregate === "count"
          ? rest.reduce((sum, entry) => sum + entry.value, 0)
          : null;
      points = valued
        .filter((entry) => kept.has(entry.group))
        .map(({ label, value }) => ({ label, value }));
      if (restValue !== null)
        points.push({ label: `Other (${String(rest.length)})`, value: restValue });
    } else points = valued.map(({ label, value }) => ({ label, value }));
  }
  return {
    points,
    xLabel: xColumn.label,
    yLabel: yColumn === undefined ? "Rows" : yColumn.label,
    aggregate,
    total: input.table.rows.length,
  };
}

function shorten(label: string, max: number): string {
  const chars = Array.from(label);
  return chars.length <= max ? label : `${chars.slice(0, max - 1).join("")}…`;
}

function domain(points: readonly ChartPoint[]): { low: number; high: number; step: number } {
  const values = points.map((point) => point.value);
  const min = Math.min(0, ...values);
  const max = Math.max(0, ...values);
  const step = niceStep(max - min || 1, 4);
  return { low: Math.floor(min / step) * step, high: Math.ceil(max / step) * step || step, step };
}

function ticks(low: number, high: number, step: number): number[] {
  const out: number[] = [];
  for (let value = low; value <= high + step / 2 && out.length < 12; value += step)
    out.push(round2(value));
  return out;
}

const W = 640;
const H = 300;
const LEFT = 56;
const RIGHT = 16;
const TOP = 16;
const BOTTOM = 44;

function verticalChart(
  series: ChartSeries,
  line: boolean,
  titleId: string,
  descId: string,
  title: string,
  desc: string,
): SafeHtml {
  const { low, high, step } = domain(series.points);
  const plotW = W - LEFT - RIGHT;
  const plotH = H - TOP - BOTTOM;
  const y = (value: number) => round2(TOP + plotH - ((value - low) / (high - low)) * plotH);
  const grid = ticks(low, high, step).map(
    (tick) =>
      html`<g class="k-chart-tick"
        ><line x1="${LEFT}" x2="${W - RIGHT}" y1="${y(tick)}" y2="${y(tick)}"></line
        ><text x="${LEFT - 8}" y="${y(tick) + 4}" text-anchor="end">${formatCompact(tick)}</text></g
      >`,
  );
  const count = Math.max(series.points.length, 1);
  const band = plotW / count;
  const labelEvery = Math.max(1, Math.ceil(count / 8));
  const xLabels = series.points.map((point, index) =>
    index % labelEvery === 0 || index === count - 1
      ? html`<text
          class="k-chart-x"
          x="${round2(LEFT + band * index + band / 2)}"
          y="${H - BOTTOM + 18}"
          text-anchor="middle"
          >${shorten(point.label, line ? 12 : 10)}</text
        >`
      : null,
  );
  let marks: SafeHtml;
  if (line) {
    const coords = series.points.map(
      (point, index) => [round2(LEFT + band * index + band / 2), y(point.value)] as const,
    );
    const path = coords
      .map(([px, py], index) => `${index === 0 ? "M" : "L"}${String(px)} ${String(py)}`)
      .join(" ");
    const first = coords[0];
    const last = coords[coords.length - 1];
    const area =
      first === undefined || last === undefined
        ? ""
        : `${path} L${String(last[0])} ${String(y(Math.max(low, 0)))} L${String(first[0])} ${String(y(Math.max(low, 0)))} Z`;
    marks = html`<path class="k-chart-area" d="${area}"></path
      ><path class="k-chart-line" d="${path}"></path>${coords.map(
        ([px, py], index) =>
          html`<circle class="k-chart-dot" cx="${px}" cy="${py}" r="3.5"
            ><title>
              ${series.points[index]?.label ?? ""}:
              ${formatNumber(series.points[index]?.value ?? 0)}
            </title></circle
          >`,
      )}`;
  } else {
    const width = round2(Math.max(4, Math.min(56, band * 0.62)));
    const zero = y(Math.max(low, Math.min(0, high)));
    marks = html`${series.points.map((point, index) => {
      const top = Math.min(y(point.value), zero);
      const height = round2(Math.max(1, Math.abs(y(point.value) - zero)));
      return html`<rect
        class="k-chart-bar"
        x="${round2(LEFT + band * index + (band - width) / 2)}"
        y="${round2(top)}"
        width="${width}"
        height="${height}"
        rx="3"
        ><title>${point.label}: ${formatNumber(point.value)}</title></rect
      >`;
    })}`;
  }
  return html`<svg
    class="k-chart-svg"
    viewBox="0 0 ${W} ${H}"
    role="img"
    aria-labelledby="${titleId} ${descId}"
  >
    <title id="${titleId}">${title}</title>
    <desc id="${descId}">${desc}</desc>
    ${grid}
    <line
      class="k-chart-axis"
      x1="${LEFT}"
      x2="${W - RIGHT}"
      y1="${y(Math.max(low, 0))}"
      y2="${y(Math.max(low, 0))}"
    ></line>
    ${marks}${xLabels}
  </svg>`;
}

function horizontalChart(
  series: ChartSeries,
  titleId: string,
  descId: string,
  title: string,
  desc: string,
): SafeHtml {
  const rowH = 30;
  const labelW = 150;
  const height = TOP + series.points.length * rowH + 24;
  const { low, high } = domain(series.points);
  const plotW = W - labelW - 70;
  const x = (value: number) => round2(labelW + ((value - low) / (high - low)) * plotW);
  const zero = x(Math.max(low, Math.min(0, high)));
  const rows = series.points.map((point, index) => {
    const top = TOP + index * rowH;
    const left = Math.min(x(point.value), zero);
    const width = round2(Math.max(1, Math.abs(x(point.value) - zero)));
    return html`<g
      ><text class="k-chart-x" x="${labelW - 10}" y="${top + 19}" text-anchor="end"
        >${shorten(point.label, 20)}</text
      ><rect
        class="k-chart-bar"
        x="${round2(left)}"
        y="${top + 6}"
        width="${width}"
        height="${rowH - 12}"
        rx="3"
      ></rect
      ><text class="k-chart-value" x="${round2(Math.max(x(point.value), zero) + 8)}" y="${top + 19}"
        >${formatCompact(point.value)}</text
      ></g
    >`;
  });
  return html`<svg
    class="k-chart-svg"
    viewBox="0 0 ${W} ${height}"
    role="img"
    aria-labelledby="${titleId} ${descId}"
  >
    <title id="${titleId}">${title}</title>
    <desc id="${descId}">${desc}</desc>
    <line class="k-chart-axis" x1="${zero}" x2="${zero}" y1="${TOP}" y2="${height - 24}"></line>
    ${rows}
  </svg>`;
}

const AGGREGATE_WORDS: Readonly<Record<string, string>> = {
  sum: "Total",
  avg: "Average",
  min: "Lowest",
  max: "Highest",
  count: "Number of rows",
};

export function describeSeries(series: ChartSeries): string {
  const word = AGGREGATE_WORDS[series.aggregate] ?? "Total";
  const measure = series.aggregate === "count" ? word : `${word} ${series.yLabel}`;
  if (series.points.length === 0) return `${measure} by ${series.xLabel}: no values.`;
  const top = [...series.points].sort((a, b) => b.value - a.value)[0];
  return `${measure} by ${series.xLabel}, ${String(series.points.length)} groups from ${formatNumber(series.total)} rows. Highest: ${top?.label ?? ""} at ${formatNumber(top?.value ?? 0)}.`;
}

export function chartSvg(
  series: ChartSeries,
  variant: string,
  ids: { title: string; desc: string },
  title: string,
): SafeHtml {
  const desc = describeSeries(series);
  if (variant === "hbar") return horizontalChart(series, ids.title, ids.desc, title, desc);
  return verticalChart(series, variant === "line", ids.title, ids.desc, title, desc);
}

export function seriesTable(series: ChartSeries): SafeHtml {
  const word = AGGREGATE_WORDS[series.aggregate] ?? "Total";
  return html`<table class="k-table k-table--compact">
    <thead>
      <tr>
        <th scope="col">${series.xLabel}</th>
        <th scope="col" class="k-num">
          ${series.aggregate === "count" ? word : `${word} ${series.yLabel}`}
        </th>
      </tr>
    </thead>
    <tbody>
      ${series.points.map(
        (point) =>
          html`<tr>
            <th scope="row">${point.label}</th>
            <td class="k-num">${formatNumber(point.value)}</td>
          </tr>`,
      )}
    </tbody>
  </table>`;
}
