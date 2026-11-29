# Design system

One product, one look: the landing page, docs, Studio, Runs, Agents, Workflows, Control, Evals and Settings all share the same shell, tokens and handful of classes. Tokens live in `apps/web/src/styles/tokens.css`; the shared classes are `@utility` blocks in `apps/web/src/app/globals.css`; page primitives are in `apps/web/src/components/ui/page.tsx`.

## Shell

- From 1024 px, a left sidebar (240 px, collapsible to 60 px, remembered per browser) holds search, the main sections, Docs, status, Settings and the theme switch. The page sits in a framed panel beside it (`bg-bg`, 16 px radius, hairline border, soft shadow) on a slightly darker canvas.
- Below 1024 px, a 56 px top bar with a menu button opens the same navigation as a drawer.
- `--shell-top` is the height of whatever is fixed above the page (56 px on phones and tablets, 0 on desktop); sticky elements use `top-(--shell-top)`.

## Type

Two families, self-hosted with `next/font/local` and metric-matched fallbacks, so nothing shifts when they load.

- **Geist** is the interface: titles, body, controls, tables, numbers (`tabular`). Its monospaced cut, Geist Mono (`font-mono`), is reserved for code, paths, IDs, JSON and commands.
- **Newsreader** (`font-serif`, optical sizes) carries Delegate's old-school character in the places that set the tone: the wordmark and the two hero headlines (landing and Studio home).

Roles: `title-hero` (serif, fluid 40–72 px), `title-page` (semibold, fluid 26–34 px, tight), `title-section` (18 px semibold), `title-card` (14 px medium), `lead` (fluid 16–18 px). Fixed steps for UI text: 12, 13, 14, 16, 18 px. Letter spacing is natural; only titles are tightened.

## Colour

Neutral zinc greys tuned separately for light and dark, ink for primary actions, one blue accent for links, focus and selection, and semantic colours only for status. Every text colour passes WCAG AA on every surface it sits on.

| Token | Light | Dark | Use |
| --- | --- | --- | --- |
| `canvas` | `#f3f3f4` | `#09090b` | shell background, sidebar |
| `bg` | `#ffffff` | `#111113` | page panel |
| `surface` / `surface-2` / `surface-3` | `#ffffff` / `#f5f5f6` / `#ededef` | `#151517` / `#1b1b1e` / `#232327` | cards, fills, pressed |
| `border` / `border-strong` | `#e8e8ea` / `#d6d6da` | `#26262a` / `#34343a` | hairlines |
| `text` / `text-muted` / `text-subtle` | `#0a0a0b` / `#52525b` / `#686871` | `#f4f4f5` / `#a6a6ad` / `#8c8c95` | text |
| `ink` | `#18181b` | `#f4f4f5` | primary buttons, selected chips |
| `accent` | `#2f55e4` | `#8aa4ff` | links, focus, selection |
| `success` / `warning` / `danger` | `#137342` / `#8c5100` / `#c0262d` | `#45c486` / `#e6a23c` / `#ff7a73` | status only |

## Shape, space and motion

- Radii: 8 px controls, 12 px cards, 16 px panels and dialogs; pills only for chips, badges, dots and avatars.
- Hairline borders with very soft shadows; larger shadows only for popovers, dialogs and hovered cards.
- 4 px grid. Page padding, section rhythm and display sizes are fluid (`clamp`), so layouts breathe on large screens and tighten on small ones without breakpoints jumping.
- Transitions 150–250 ms, ease-out; skeletons shimmer; motion never decorates.

## Adaptive layout

Components that change layout with width are `@container`s and use container variants (`@md:`, `@lg:`), so the same component works in a 380 px side panel, a phone and a wide page. Collections use `auto-grid`; tables sit in `table-wrap` and scroll inside it; primary lists become stacked rows in narrow containers.

## Components

`btn` with `btn-primary` (ink, one per view), `btn-secondary`, `btn-ghost`, `btn-accent` (rare), `btn-danger`, `btn-danger-ghost` and sizes `btn-lg` (44), default (36), `btn-sm` (32), `btn-xs` (28), `btn-icon`. Also `field`, `field-area`, `field-label`, `field-hint`, `card`, `card-interactive`, `card-muted`, `panel`, `chip`, `badge` (+ `-accent`, `-success`, `-warning`, `-danger`), `tablist`, `segmented`, `tab`, `eyebrow`, `link`, `kbd`, `skeleton`, `popover`, `menu-item`, `dialog`, `toast`, `table-wrap`, `table-ui`, `code-block`, `auto-grid`, `page`, `page-narrow`, `page-wide`, `page-y`, `stack` and `hero-backdrop`. React primitives: `PageShell`, `PageHeader`, `Section`, `EmptyState`, `Stat` and `Button`.

Icons only where they help recognition: navigation, icon-only buttons (with a label), close, dropdown chevrons, attach, send, copy and alert status. No decorative icon tiles, gradients, glows or emoji.

## Project chat

The Studio thread lives in `components/studio/chat/` (`messages.tsx`, `markdown.tsx`) and `thread-panel.tsx`. One time-ordered conversation: requests are `UserMessage` bubbles (surface-2, 16 px radius, right); replies are `AssistantMessage` content on the background with no bubble. Work is a `WorkBlock` (bordered surface, one `StepLine` per step, spinner only on the running step, collapsed to a one-line summary once done). Actions (time, copy, edit, ask again, preview, restore, bookmark) are 28 px ghost icon or text buttons that fade in on hover and stay visible on touch. Errors and outcomes use `InlineError` (danger only for real failures, neutral for a stop or a run that made no version). Suggestions and starter prompts are 28 px bordered text buttons, never pills. Markdown renders to React elements only; code blocks use the `--syntax-*` tokens, a slim header with Copy, sideways scroll and collapse past 18 lines. The composer is one 16 px-radius box: attach, mode menu, model picker and a round 32 px ink send button that becomes Stop.
