import { html, type SafeHtml } from "./html";

function svg(inner: SafeHtml[]): SafeHtml {
  return html`<svg class="k-art" viewBox="0 0 400 320" aria-hidden="true" focusable="false">
    ${inner}
  </svg>`;
}

function rings(): SafeHtml {
  return svg([
    html`<rect class="k-art-3" x="0" y="0" width="400" height="320" rx="24"></rect>`,
    html`<circle class="k-art-2" cx="250" cy="160" r="118"></circle>`,
    html`<circle class="k-art-line" cx="250" cy="160" r="86"></circle>`,
    html`<circle class="k-art-line" cx="250" cy="160" r="54"></circle>`,
    html`<circle class="k-art-1" cx="250" cy="160" r="22"></circle>`,
    html`<circle class="k-art-1" cx="112" cy="96" r="10"></circle>`,
    html`<circle class="k-art-line" cx="112" cy="96" r="26"></circle>`,
    html`<path class="k-art-line" d="M40 260 C120 230 170 290 250 262 S360 232 380 248"></path>`,
  ]);
}

function grid(): SafeHtml {
  const cells: SafeHtml[] = [
    html`<rect class="k-art-3" x="0" y="0" width="400" height="320" rx="24"></rect>`,
  ];
  const filled = new Set([1, 6, 8, 13, 15, 18]);
  const soft = new Set([3, 4, 10, 11, 17, 21]);
  for (let index = 0; index < 24; index += 1) {
    const column = index % 6;
    const row = Math.floor(index / 6);
    const className = filled.has(index) ? "k-art-1" : soft.has(index) ? "k-art-2" : "k-art-line";
    cells.push(
      html`<rect
        class="${className}"
        x="${36 + column * 56}"
        y="${36 + row * 64}"
        width="44"
        height="48"
        rx="10"
      ></rect>`,
    );
  }
  return svg(cells);
}

function waves(): SafeHtml {
  const lines = [0, 1, 2, 3, 4].map(
    (index) =>
      html`<path
        class="${index === 2 ? "k-art-stroke" : "k-art-line"}"
        d="M-10 ${80 + index * 40} C80 ${40 + index * 40} 140 ${120 + index * 40} 210 ${80 + index * 40} S330 ${40 + index * 40} 410 ${80 + index * 40}"
      ></path>`,
  );
  return svg([
    html`<rect class="k-art-3" x="0" y="0" width="400" height="320" rx="24"></rect>`,
    html`<circle class="k-art-2" cx="300" cy="96" r="54"></circle>`,
    ...lines,
    html`<circle class="k-art-1" cx="210" cy="160" r="12"></circle>`,
  ]);
}

function steps(): SafeHtml {
  const bars = [0, 1, 2, 3, 4].map(
    (index) =>
      html`<rect
        class="${index === 4 ? "k-art-1" : index % 2 === 0 ? "k-art-2" : "k-art-line"}"
        x="${44 + index * 66}"
        y="${236 - index * 40}"
        width="50"
        height="${40 + index * 40}"
        rx="8"
      ></rect>`,
  );
  return svg([
    html`<rect class="k-art-3" x="0" y="0" width="400" height="320" rx="24"></rect>`,
    html`<path class="k-art-line" d="M40 284 H360"></path>`,
    ...bars,
    html`<path class="k-art-stroke" d="M68 222 L134 182 L200 142 L266 102 L332 62"></path>`,
  ]);
}

function orbit(): SafeHtml {
  return svg([
    html`<rect class="k-art-3" x="0" y="0" width="400" height="320" rx="24"></rect>`,
    html`<ellipse class="k-art-line" cx="200" cy="160" rx="160" ry="70"></ellipse>`,
    html`<ellipse class="k-art-line" cx="200" cy="160" rx="100" ry="120"></ellipse>`,
    html`<circle class="k-art-2" cx="200" cy="160" r="52"></circle>`,
    html`<circle class="k-art-1" cx="200" cy="160" r="20"></circle>`,
    html`<circle class="k-art-1" cx="360" cy="160" r="9"></circle>`,
    html`<circle class="k-art-2" cx="200" cy="40" r="14"></circle>`,
    html`<circle class="k-art-line" cx="96" cy="230" r="11"></circle>`,
  ]);
}

function blocks(): SafeHtml {
  return svg([
    html`<rect class="k-art-3" x="0" y="0" width="400" height="320" rx="24"></rect>`,
    html`<rect class="k-art-line" x="64" y="48" width="220" height="140" rx="14"></rect>`,
    html`<rect class="k-art-2" x="104" y="88" width="230" height="150" rx="14"></rect>`,
    html`<rect class="k-art-surface" x="144" y="128" width="216" height="140" rx="14"></rect>`,
    html`<rect class="k-art-1" x="168" y="152" width="96" height="12" rx="6"></rect>`,
    html`<rect class="k-art-line" x="168" y="180" width="160" height="10" rx="5"></rect>`,
    html`<rect class="k-art-line" x="168" y="202" width="128" height="10" rx="5"></rect>`,
    html`<rect class="k-art-1" x="168" y="232" width="56" height="20" rx="10"></rect>`,
  ]);
}

const MOTIF_ART: Readonly<Record<string, () => SafeHtml>> = {
  rings,
  grid,
  waves,
  steps,
  orbit,
  blocks,
};

export function motifArt(motif: string): SafeHtml {
  return (MOTIF_ART[motif] ?? rings)();
}
