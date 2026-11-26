import { html, type SafeHtml } from "./html";

type Shape =
  | { d: string }
  | { c: readonly [number, number, number] }
  | { r: readonly [number, number, number, number, number] };

const ICON_SHAPES = {
  check: [{ d: "M5 12.5l4.5 4.5L19 7.5" }],
  clock: [{ c: [12, 12, 8.5] }, { d: "M12 7.5V12l3 2" }],
  star: [{ d: "M12 3.8l2.5 5.2 5.6.8-4.1 3.9 1 5.6L12 16.6l-5 2.7 1-5.6-4.1-3.9 5.6-.8z" }],
  calendar: [{ r: [4, 5.5, 16, 14.5, 2] }, { d: "M4 10h16M8.5 3.5v4M15.5 3.5v4" }],
  pin: [
    { d: "M12 21s-6.5-5.6-6.5-11a6.5 6.5 0 0 1 13 0c0 5.4-6.5 11-6.5 11z" },
    { c: [12, 10, 2.3] },
  ],
  phone: [
    {
      d: "M6.5 3.5h3l1.5 4.5-2 1.5a11 11 0 0 0 5.5 5.5l1.5-2 4.5 1.5v3a2 2 0 0 1-2 2A16 16 0 0 1 4.5 5.5a2 2 0 0 1 2-2z",
    },
  ],
  mail: [{ r: [3.5, 5.5, 17, 13, 2] }, { d: "M4 7l8 6 8-6" }],
  heart: [
    {
      d: "M12 20s-7.5-4.6-7.5-10.2A4.3 4.3 0 0 1 12 7.3a4.3 4.3 0 0 1 7.5 2.5C19.5 15.4 12 20 12 20z",
    },
  ],
  leaf: [{ d: "M5 19c0-8 5-13.5 14-14 .3 9-5 14-13 14zM5 19l7-7" }],
  paw: [
    { c: [8.2, 7.8, 1.8] },
    { c: [15.8, 7.8, 1.8] },
    { c: [5.2, 12.2, 1.6] },
    { c: [18.8, 12.2, 1.6] },
    {
      d: "M12 12.5c-3 0-5 3.5-5 5.3 0 1.4 1.2 2.2 2.6 2 1-.1 1.6-.6 2.4-.6s1.4.5 2.4.6c1.4.2 2.6-.6 2.6-2 0-1.8-2-5.3-5-5.3z",
    },
  ],
  home: [{ d: "M4 11l8-6.5 8 6.5M6.5 9.5v10h11v-10M10 19.5v-5h4v5" }],
  users: [
    { c: [9, 8.5, 3] },
    {
      d: "M3.5 19c.6-3.2 2.8-5 5.5-5s4.9 1.8 5.5 5M15.5 5.8a3 3 0 0 1 0 5.4M17 14.2c2 .5 3.2 2.1 3.5 4.8",
    },
  ],
  shield: [{ d: "M12 3.5l7 2.5v5.5c0 4.5-3 7.8-7 9-4-1.2-7-4.5-7-9V6zM9 12l2 2 4-4" }],
  bolt: [{ d: "M13 3L5.5 13.5H11L10 21l8-11h-5.5z" }],
  chart: [{ d: "M4.5 19.5h15M7.5 16.5v-5M11 16.5v-9M14.5 16.5v-7M18 16.5V6" }],
  book: [{ d: "M5 5.5a2 2 0 0 1 2-2h12v14H7a2 2 0 0 0-2 2zM5 19.5a2 2 0 0 0 2 2h12v-4" }],
  code: [{ d: "M8.5 8l-4 4 4 4M15.5 8l4 4-4 4M13.5 5.5l-3 13" }],
  terminal: [{ r: [3.5, 4.5, 17, 15, 2] }, { d: "M7.5 9.5l3 2.5-3 2.5M12.5 15h4" }],
  globe: [
    { c: [12, 12, 8.5] },
    {
      d: "M3.5 12h17M12 3.5c2.5 2.5 3.5 5.5 3.5 8.5s-1 6-3.5 8.5c-2.5-2.5-3.5-5.5-3.5-8.5s1-6 3.5-8.5z",
    },
  ],
  chat: [
    {
      d: "M5 5.5h14A1.5 1.5 0 0 1 20.5 7v8.5A1.5 1.5 0 0 1 19 17h-8l-4.5 3.5V17H5a1.5 1.5 0 0 1-1.5-1.5V7A1.5 1.5 0 0 1 5 5.5z",
    },
  ],
  briefcase: [{ r: [3.5, 7.5, 17, 12, 2] }, { d: "M9 7.5v-2h6v2M3.5 12.5h17" }],
  coffee: [
    {
      d: "M5 9.5h11v5a4.5 4.5 0 0 1-4.5 4.5h-2A4.5 4.5 0 0 1 5 14.5zM16 11h1.5a2.5 2.5 0 0 1 0 5H16M8.5 3.5V6M12 3.5V6",
    },
  ],
  sun: [
    { c: [12, 12, 3.8] },
    { d: "M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6L7 7M17 17l1.4 1.4M5.6 18.4L7 17M17 7l1.4-1.4" },
  ],
  moon: [{ d: "M19 14.5A7.5 7.5 0 0 1 9.5 5a7.5 7.5 0 1 0 9.5 9.5z" }],
  "arrow-left": [{ d: "M19 12H5M10.5 6.5L5 12l5.5 5.5" }],
  pencil: [{ d: "M4.5 19.5l1-4L16 5a2.1 2.1 0 0 1 3 3L8.5 18.5zM14 7l3 3" }],
  trash: [{ d: "M4.5 7h15M9.5 7V4.5h5V7M6.5 7l1 13h9l1-13M10 11v5.5M14 11v5.5" }],
  close: [{ d: "M6 6l12 12M18 6L6 18" }],
  "arrow-right": [{ d: "M5 12h14M13.5 6.5L19 12l-5.5 5.5" }],
  plus: [{ d: "M12 5v14M5 12h14" }],
  search: [{ c: [11, 11, 6] }, { d: "M15.5 15.5L20 20" }],
  list: [{ d: "M9 7h11M9 12h11M9 17h11M4.5 7h.01M4.5 12h.01M4.5 17h.01" }],
  layers: [{ d: "M12 4l8.5 4.5L12 13 3.5 8.5zM3.5 12.5L12 17l8.5-4.5M3.5 16.5L12 21l8.5-4.5" }],
  gift: [
    { r: [4.5, 11, 15, 9.5, 1] },
    { d: "M3.5 8h17v3h-17zM12 8v12.5M12 8c-1.5-3-5-3-5-1s3 1 5 1zM12 8c1.5-3 5-3 5-1s-3 1-5 1z" },
  ],
  truck: [
    { d: "M3.5 6.5h10v10h-10zM13.5 10h4l3 3.5v3h-7" },
    { c: [7.5, 17.5, 1.8] },
    { c: [17, 17.5, 1.8] },
  ],
  tag: [{ d: "M4 4h7.5l8.5 8.5-7.5 7.5L4 11.5zM8 8h.01" }],
  bell: [{ d: "M6.5 16.5V11a5.5 5.5 0 0 1 11 0v5.5L19 18H5zM10 20.5h4" }],
  flag: [{ d: "M5.5 21V4M5.5 4.5h11l-2 4 2 4h-11" }],
  target: [{ c: [12, 12, 8.5] }, { c: [12, 12, 5] }, { c: [12, 12, 1.5] }],
  trophy: [
    {
      d: "M8 4.5h8v5a4 4 0 0 1-8 0zM8 6.5H5v1a3 3 0 0 0 3 3M16 6.5h3v1a3 3 0 0 1-3 3M12 13.5V17M8.5 20.5h7M9.5 17h5",
    },
  ],
  map: [{ d: "M9 5L3.5 7v12L9 17l6 2 5.5-2V5L15 7zM9 5v12M15 7v12" }],
  sprout: [
    {
      d: "M12 20v-8M12 12c0-3.5-2.5-6-6.5-6 0 4 2.5 6 6.5 6zM12 14c0-3 2-5.5 6-5.5 0 3.5-2 5.5-6 5.5z",
    },
  ],
  palette: [
    {
      d: "M12 3.5a8.5 8.5 0 0 0 0 17c1.2 0 1.8-.8 1.8-1.7 0-1.4-1.3-1.6-1.3-2.8 0-1 .8-1.5 1.8-1.5h2.2a4 4 0 0 0 4-4c0-3.9-3.8-7-8.5-7z",
    },
    { c: [8, 10.5, 1] },
    { c: [12, 7.5, 1] },
    { c: [16, 10.5, 1] },
  ],
  info: [{ c: [12, 12, 8.5] }, { d: "M12 11v5M12 8h.01" }],
  alert: [{ d: "M12 4l9 15.5H3zM12 10v4M12 17h.01" }],
  compass: [{ c: [12, 12, 8.5] }, { d: "M15.5 8.5l-2 5-5 2 2-5z" }],
  wrench: [{ d: "M14.5 5.5a4 4 0 0 0-5 5L4 16l4 4 5.5-5.5a4 4 0 0 0 5-5L16 12l-2.5-.5L13 9z" }],
  music: [
    {
      d: "M9 18V6l10-2v12M9 18a2.5 2.5 0 1 1-2.5-2.5A2.5 2.5 0 0 1 9 18zM19 16a2.5 2.5 0 1 1-2.5-2.5A2.5 2.5 0 0 1 19 16z",
    },
  ],
  dumbbell: [{ d: "M6.5 8v8M17.5 8v8M4 10v4M20 10v4M6.5 12h11" }],
  graduation: [{ d: "M3 9.5L12 5l9 4.5-9 4.5zM7 11.5v4c1.5 1.5 3 2 5 2s3.5-.5 5-2v-4M21 9.5v5" }],
  utensils: [{ d: "M7 3.5v17M4.5 3.5v5a2.5 2.5 0 0 0 5 0v-5M16.5 20.5v-17c-2 1-3 3.5-3 6.5v3h3" }],
  sparkline: [{ d: "M3.5 16l4.5-5 3.5 3 4-6 4.5 4" }],
} as const satisfies Record<string, readonly Shape[]>;

export type IconId = keyof typeof ICON_SHAPES;

export const ICON_IDS: readonly IconId[] = (Object.keys(ICON_SHAPES) as IconId[]).sort();

export function isIconId(value: unknown): value is IconId {
  return typeof value === "string" && Object.hasOwn(ICON_SHAPES, value);
}

function shapeHtml(shape: Shape): SafeHtml {
  if ("d" in shape) return html`<path d="${shape.d}"></path>`;
  if ("c" in shape)
    return html`<circle cx="${shape.c[0]}" cy="${shape.c[1]}" r="${shape.c[2]}"></circle>`;
  const [x, y, width, height, radius] = shape.r;
  return html`<rect x="${x}" y="${y}" width="${width}" height="${height}" rx="${radius}"></rect>`;
}

export function icon(id: string | undefined, fallback: IconId = "check"): SafeHtml {
  const chosen: IconId = isIconId(id) ? id : fallback;
  const shapes: readonly Shape[] = ICON_SHAPES[chosen];
  return html`<svg class="k-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
    ${shapes.map(shapeHtml)}
  </svg>`;
}
