# @delegate/studio-kit

The kit is Studio's vocabulary and its only renderer (ADR 0017). Models choose blocks from this catalogue and fill typed slots; this package turns the resulting `ProjectSpec` into static files. Nothing a model writes is ever executed or emitted as markup.

| Export | What it is |
|---|---|
| `createKitCompiler()` | `ProjectCompiler`: `catalogue()`, `appRuntime()`, `compile(spec, target, { datasets })` |
| `createKitScaffolder()` | `Scaffolder`: `detectArchetype`, `scaffold` (version 0 from the visitor's words), `defaultBlock` |
| `KIT_VERSION`, `KIT_CATALOGUE`, `KIT_JS` | the semver kit version, the parsed catalogue, the pinned runtime script |

## Layout

| Path | Contents |
|---|---|
| `src/catalogue/` | one file per block family (41 blocks), `snapshots/<major>.<minor>.json` per released minor |
| `src/themes/` | seven themes as token sets, the WCAG contrast computation, the one stylesheet generator |
| `src/render/` | `html` (escapes every interpolation, composes only `SafeHtml`), one renderer per block type, inline SVG charts and drawings, the page shell |
| `src/expr/` | the expression language for computed fields: tokenizer, parser and a total, step-budgeted evaluator |
| `src/app/` | the pure `AppRuntime` (seed state, reducer, evaluator) shared with the browser |
| `src/runtime/` | the browser script, written in TypeScript and transpiled into one classic script (`kit-js.generated.ts`) |
| `src/compile.ts` | validation, dataset binding by hash, pages, stylesheet, script, `site.json`, `README.md`, manifest |
| `src/scaffold/` | keyword rules, default slots per block type, one builder per archetype |

## Rules the code keeps

- **One escaping path.** Every byte a slot or a dataset cell contributes is passed through `escapeHtml` by the `html` tag, and lands in text content. Ids, classes and data attributes come from validated slugs and kit tokens only; links come only from `parseStudioLink`. Data the runtime needs (collection models, summary formulas) travels as escaped JSON text inside `<template>` elements, never in attributes.
- **No inline script, style attribute, event handler, font or image.** System font stacks and inline SVG only. The executable set is exactly `assets/kit.js`, whose bytes are pinned by `KIT_JS`.
- **Same bytes for both targets.** Preview and export serve identical files with relative URLs; the export adds `site.json` and `README.md` only (the exporter adds `delegate.json` and `delegate-ai.json`).
- **The runtime is the same code as the checker's runtime.** `src/expr/expression.ts` and `src/app/core.ts` are compiled into the browser script, so a reducer scenario that passes in the checker behaves the same in the browser.
- **The bridge is opt-in by origin.** The runtime talks to its parent only when it runs in an opaque-origin frame and the parent sends `init`; an exported site never posts a message, even when framed by another site.

## Changing the kit

- Regenerate the runtime after editing anything it is built from: `UPDATE_KIT_RUNTIME=1 pnpm --filter @delegate/studio-kit exec vitest run src/runtime/build-runtime.test.ts`. The test fails when the committed script differs from the sources, grows past 60 KB, or gains `innerHTML`, `eval` or module syntax.
- Within a major version never remove or narrow a block, variant, slot, option, theme, accent, font or icon; the catalogue-superset test compares against every snapshot of the same major. When a minor is released, add its snapshot: `UPDATE_KIT_CATALOGUE=1 pnpm --filter @delegate/studio-kit exec vitest run src/catalogue`.
- A rendering change changes output hashes and is at least a patch bump of `KIT_VERSION`.
- To look at every block in every theme: `KIT_GALLERY_OUT=/some/dir pnpm --filter @delegate/studio-kit exec vitest run src/gallery.test.ts`, then serve that directory.
