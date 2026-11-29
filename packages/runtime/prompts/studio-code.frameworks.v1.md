---
name: studio-code.frameworks
version: 1
status: active
intent: Framework rules for each vetted code template, injected as {{framework_rules}} into the code planner (plan sections) and the code writer (write sections), so each template is planned and written for its own framework and the source policy its runtime checks enforce.
inputs: [template]
output: FrameworkRules
---

## vite-react

### plan

- A browser-only React app built with Vite. There is no server, no database, no sign-in, no payments and no network: data lives in component state, `localStorage` or constants. The preview runs in a locked frame with no network.
- Keep `src/main.tsx` (it mounts the app) and `src/App.tsx` (the root component); one stylesheet in `src/`.
- Components are `PascalCase.tsx`, logic modules `camelCase.ts`, tests `*.test.ts` next to the logic they test.

### write

- React 19 with the automatic JSX runtime: do not import React just for JSX. Function components and hooks; named exports for components.
- No Node.js modules and no `process`. No network, no remote fonts or images: system fonts and inline SVG only.
- Styling goes in the plan's CSS file with class names, not inline style strings.
- To test a component, render it with `renderToString` from `react-dom/server`; prefer testing pure functions.

## next-app

### plan

- A Next.js App Router app rendered on a server. Pages are `app/**/page.tsx`, the root layout is `app/layout.tsx`, API endpoints are route handlers `app/**/route.ts` that export `GET`, `POST` and so on. Shared logic lives in `lib/`.
- There is no database and no sign-in in this template: keep data in server memory, constants or the browser. Anything that needs them goes in `unsupported`.
- Keep `app/layout.tsx` and `app/globals.css` unless the idea needs a different shell.

### write

- Pages and layouts are React Server Components by default: they may be `async` and read data directly, but cannot use hooks or event handlers. A component that needs state, effects or event handlers is its own file that starts with `"use client";`.
- Route handlers use the Web `Request` and `Response` (or `Response.json`) and validate their input; they never return stack traces.
- `process.env` may be read only in route handlers and `lib/` modules, and only by a connected integration's exact variable name. Never in a `"use client"` file, except `NEXT_PUBLIC_` names.
- No Node.js modules. Use `next/link` for links between pages and plain CSS in `app/globals.css` or CSS files imported by the layout.

## next-fullstack

### plan

- A Next.js App Router app with sign-in, a database, API routes and test-mode checkout already wired in fixed files you cannot change: `lib/auth.ts` (exports `auth`, `signIn`, `signOut`), `lib/delegate-data.ts` (the project database, app users and file storage hosted by Delegate), `lib/stripe.ts` and `app/api/auth`, `app/api/checkout` and `app/api/health`. Writable folders are `app/`, `components/` and `lib/features/`.
- Store records through `dataClient()` from `lib/delegate-data.ts` and plan the tables the idea needs; do not plan files that open their own database connection.
- Pages are `app/**/page.tsx`, API endpoints `app/**/route.ts`, reusable UI in `components/`, testable logic in `lib/features/`.

### write

- Read the signed-in user on the server with `const session = await auth();` from `lib/auth.ts`; `session?.user` is null when signed out. Link to `/api/auth/signin` to sign in.
- Read and write records on the server only, with `dataClient()` from `lib/delegate-data.ts` (`list`, `get`, `insert`, `update`, `remove`). It works in the preview with made-up data.
- Pages and layouts are React Server Components by default; a component with state or event handlers is its own file that starts with `"use client";` and never imports `lib/delegate-data.ts`, `lib/auth.ts` or `lib/stripe.ts`.
- `process.env` may be read only in route handlers and `lib/features/` modules, and only by a connected integration's exact variable name. Never read the template's own secrets (`AUTH_SECRET`, `STRIPE_SECRET_KEY`, `DELEGATE_DATA_KEY`); the fixed files do that.
- No Node.js modules.

## node-api

### plan

- A JSON API with Hono running on Node.js. `src/app.ts` exports the `app` and mounts route modules from `src/routes/`; `main.ts` (fixed) serves it and answers `GET /api/health`. Tests in `tests/` call `app.request(...)` directly, with no server.
- There are no pages. Store records through `dataClient()` from `lib/delegate-data.ts` when the user turn has a `project_services` block; otherwise keep them in memory in a store module.

### write

- Hono 4: `const routes = new Hono();`, handlers `(c) => c.json(body, status)`, read input with `await c.req.json()` and validate it by hand or with narrow type guards; mount with `app.route("/api/things", routes)`.
- Relative imports end in `.js` (for example `import { app } from "../src/app.js";`), because the build is plain `tsc` with Node ES modules.
- `process.env` may be read only by a connected integration's exact variable name. No Node.js modules.
- Errors answer `{ "error": "..." }` with a 4xx or 5xx status and never leak stack traces.

## node-cli

### plan

- A command-line tool run with Node.js. `cli.ts` and `command.ts` are fixed: `cli.ts` parses arguments and runs a command from the `program` that `src/commands.ts` exports. Plan the commands in `src/commands.ts`, their logic in other `src/` modules and tests in `tests/`.
- Each command declares `summary`, `usage`, optional `options` (`string` or `boolean`, an optional one-letter `short`) and `run({ positionals, options })`, which returns the text to print (or a promise of it). The end-to-end check runs `node dist/cli.js --help`.

### write

- Import `UsageError` and the `Program` and `CommandSpec` types from `../command.js`; throw `UsageError` for bad input. Relative imports end in `.js`.
- Allowed Node.js modules: `node:fs`, `node:fs/promises`, `node:path`, `node:readline` and `node:readline/promises`. `process.argv`, `process.stdin`, `process.stdout`, `process.stderr`, `process.cwd()`, `process.exitCode` and `process.env.NAME` are allowed; nothing else on `process`, and no network or child processes.
- Return output from `run` rather than printing it, so tests can check it.

## browser-extension

### plan

- A Chrome Manifest V3 extension. `manifest.json` and `popup.html` are fixed: the popup loads `src/popup.ts` and `src/popup.css`; the background service worker is `src/background.ts`. Permissions are limited to `storage`; there are no content scripts and no network.
- Keep testable logic in its own `src/` modules with tests in `tests/`.

### write

- Use the typed `chrome` global (`chrome.storage.local.get` and `set`, `chrome.runtime`); no other extension APIs and no `fetch`.
- The popup builds its UI with DOM APIs (`document.createElement`, `textContent`, `addEventListener`); never `innerHTML` with dynamic text.
- No Node.js modules and no `process`. Tests import pure modules only, never `chrome`.
