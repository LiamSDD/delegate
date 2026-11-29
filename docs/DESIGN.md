# Design system

One product, one look: the landing page, docs, Studio, Runs, Agents, Control, Evals and Settings all draw from the same tokens and the same handful of classes. Tokens live in `apps/web/src/styles/tokens.css`; the shared classes are `@utility` blocks in `apps/web/src/app/globals.css`.

## Type

Two families, self-hosted with `next/font/local` (`apps/web/src/fonts`), with metric-matched fallbacks so nothing shifts when they load.

- **Newsreader** (`font-serif`) carries Delegate's old-school character: the wordmark, page titles, section headings and large card titles. Optical sizing is on, so it stays crisp from 20 px to 48 px.
- **Geist** (the default sans) is everything else: body, controls, inputs, tables, labels, numbers (`tabular`). Its monospaced cut, Geist Mono (`font-mono`), is reserved for code, paths, IDs, JSON and commands.

Scale (Tailwind name, px): `2xs` 12, `xs` 13, `sm` 14 (default UI), `base` 16, `md` 18, `lg` 20, `xl` 24, `display-sm` 32, `display-md` 40, `display-lg` 48. Weights: regular, medium, semibold. Letter spacing is natural: `tracking-display` (-0.02em) and `tracking-heading` (-0.01em) on serif headings, nothing else. No uppercase labels.

## Colour

Warm neutral greys tuned separately for light and dark, one blue accent, and semantic colours only for status. Every text colour passes WCAG AA on every surface it sits on.

| Token | Light | Dark | Use |
| --- | --- | --- | --- |
| `bg` | `#f9f9f8` | `#0e0e10` | page |
| `surface` | `#ffffff` | `#161618` | cards, inputs, menus |
| `surface-2` | `#f3f3f2` | `#1e1e21` | hover, selected, code |
| `border` | `#e7e7e4` | `#28282c` | hairlines |
| `text` / `text-muted` / `text-subtle` | `#18181b` / `#55575e` / `#6b6d74` | `#ececee` / `#a3a4aa` / `#8b8c93` | text |
| `accent` | `#2f5bd6` | `#86a5ff` | primary action, focus, links, selection |
| `success` / `warning` / `danger` | `#157347` / `#8f5400` / `#bf2a2a` | `#4cc38a` / `#e8a33d` / `#ff7b72` | status only |

## Shape, space and motion

- 4 px grid; steps of 4, 8, 12, 16, 24, 32, 48, 64 px.
- Radii: 8 px controls (`rounded-md`), 10 px cards (`rounded-lg`), 12 px dialogs and the prompt box (`rounded-xl`); `rounded-full` only for chips, dots, avatars and toggles.
- Hairline borders instead of shadows; shadows only on popovers and dialogs.
- Transitions 150 to 250 ms, ease-out, colour and opacity only; motion shows work happening, never decoration.

## Components

`btn` with `btn-primary` (one per view), `btn-secondary`, `btn-ghost`, `btn-danger`, `btn-danger-ghost` and sizes `btn-lg` (40), default (36), `btn-sm` (32), `btn-xs` (28), `btn-icon`. Also `field`, `field-area`, `field-label`, `field-hint`, `card`, `card-interactive`, `chip`, `badge` (+ `-accent`, `-success`, `-warning`, `-danger`), `tab`, `eyebrow`, `link`, `kbd`, `skeleton`, `popover`, `menu-item`, `dialog`, `toast`, `table-ui` and `page` (the centred max-width container). `@/components/ui/button` wraps the button classes for React.

Icons only where they help recognition: navigation, icon-only buttons (with a label), close, dropdown chevrons, attach, send, copy and alert status. No decorative icon tiles, gradients, glows, blur or emoji.
