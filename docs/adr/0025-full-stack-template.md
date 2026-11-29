# ADR 0025: The full-stack template

- Status: Accepted
- Date: 2026-11-28
- Builds on: ADR 0017 amendment A1 and A2 (code tier, full-stack apps), ADR 0024 (code tier in Vercel Sandbox), ADR 0027 (bring your own model keys)
- Spec: `docs/superpowers/specs/2026-11-28-m7-any-model-any-build-design.md`, decision D7; plan `docs/superpowers/plans/2026-11-28-m7-3-build-buttons-and-build-anything.md`, Task 9

## Context

ADR 0017 A2 put full-stack apps (sign-in, a database, API routes, payments) on the code tier and left two choices to this record: which sign-in library the template uses, and the exact shape of the template the model writes into. The contracts already exist in `packages/studio/src/fullstack.ts`: `EnvManifestSchema` (names, purpose and where to get each variable, never a value), `checkEnvManifest`, `SmokePlanSchema`, `DeployHandoffSchema` and `vercelDeployUrl`. The binding rules do not change: generated code never runs in a Delegate function, Delegate never holds a deploy secret or an end user's data (T19), and a model never adds a dependency or edits a protected file.

## Decision

**Template `next-fullstack`** in `templates/studio/next-fullstack/`, described by a `template.json` that parses against `CodeTemplateManifestSchema` with `framework: "next"`, `stack: ["auth", "database", "api", "payments"]` and `output.kind: "server"`:

- **Next.js 16 App Router**, pinned exactly like `next-app` (16.4.6 today), with React 19.
- **Sign-in with Auth.js** (`next-auth` 5.0.0-beta.32, the App Router release line, and `@auth/drizzle-adapter` 1.11.3, which share `@auth/core` 0.41.3): a credentials provider that accepts only the seeded preview user, and a GitHub provider for the deployed app. `better-auth` is rejected: the allow-list pins one adapter path, and two sign-in libraries would double the protected configuration a model must never touch. No template depends on `better-auth`.
- **Drizzle ORM** with SQL migrations under `db/migrations/`: `@neondatabase/serverless` against Postgres when deployed, `@electric-sql/pglite` in the preview, chosen by one module that reads `DATABASE_URL` and falls back to PGlite only when the value carries the preview prefix (`PREVIEW_ENV_PREFIX`). The preview database is seeded with made-up rows.
- **API routes** under `app/api/`, including `GET /api/health`, which returns 200 with no database call so the smoke check can tell a broken server from a broken query.
- **Stripe Checkout in test mode.** In the preview, checkout goes to a local stub route that answers as a successful test payment; no card is asked for and nothing leaves the sandbox. Deployed, the same code calls Stripe with the visitor's own test or live keys.

**Files.** The model writes only under `app/`, `components/` and `lib/features/`. Everything that reads an environment variable (`lib/env.ts`, `lib/auth.ts`, `lib/stripe.ts`, `db/client.ts`, `drizzle.config.ts`) sits outside those roots, so generated code never reads `process` (the code tier's source guard refuses it) and never sees a key; the database schema, migrations and seed (`db/`) are template-owned too. A `db/features/` root is left out until the sandbox can generate a migration for a table a model adds. The preview database is an in-memory PGlite migrated and seeded at start; the seeded user's password is derived from the preview `AUTH_SECRET` (`sha256(secret + ":seed-password")`, 24 hex characters), which the smoke harness derives the same way.

**Environment manifest** (names only, kinds as `EnvVarKindSchema` defines them):

| Name | Kind | Feature |
|---|---|---|
| `AUTH_SECRET` | secret | auth |
| `AUTH_GITHUB_ID` | secret | auth |
| `AUTH_GITHUB_SECRET` | secret | auth |
| `DATABASE_URL` | url | database |
| `STRIPE_SECRET_KEY` | secret | payments |
| `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY` | public | payments |

In the preview every variable gets `previewEnvValue(name, seed)` inside the sandbox. `checkEnvManifest` fails a version that reads an undeclared or computed variable, declares a secret with a browser prefix, contains a literal key (`SECRET_LITERAL_PATTERNS`), or reads a `secret` variable from a file that starts with `"use client"`. The fix loop rewrites only the files the check names, and no pull request opens while any issue is open.

**Smoke plan** (`SmokePlanSchema`), run by a dependency-free Node harness over HTTP against the sandbox preview, never a browser, to keep CPU low:

1. `visit /` expecting a 2xx or 3xx status.
2. `sign-in` as seeded user `seed` (`seed@example.test`, password generated per preview).
3. `api GET /api/health` expecting 200.
4. `checkout` expecting `stub-success`.

The harness result is a `SmokeResultSchema` value inside the sandbox report; a failed step keeps the last version that passed (`STUDIO_FULLSTACK_COPY.smokeFailed`).

**Hand-off.** `studio-code-ship` re-checks the files and the manifest, asks a human to approve the exact files, opens one pull request on a repository the visitor's GitHub installation covers, and writes a `DeployHandoff` whose Deploy to Vercel link is built by `vercelDeployUrl` from the repository URL and the variable names alone. The visitor sets every value in their own Vercel, Neon (or Supabase) and Stripe accounts. The pull request carries the whole project (the vetted template files plus the version's own files), pinned by SHA-256; the approval is the run's tool approval (`approval.requested` and `approval.resolved`, decided at `/api/runs/:id/tool-approval` or `/api/studio/code/ship/:runId/decision`), bound to the SHA-256 of the exact file list, and only a person can approve. The run records `studio.code.ship.approved` and `studio.code.ship.opened` and writes the hand-off as a `studio-deploy-handoff` artifact. At delivery the files are loaded, hashed and checked again; any difference from the approved set opens nothing.

**Budgets.** On the free model chain the template is written within `CODE_BUDGETS` and `CODE_LIMITS`; on the visitor's own model (run audience `byok`, ADR 0027) within the larger `CODE_BUDGETS_BYOK` and `CODE_LIMITS_BYOK` of ADR 0028. Server previews and sandbox time stay metered as ADR 0024 sets, with limits enforced on the server and neutral copy (owner decision of 2026-11-28: no visible guest distinction).

## Alternatives rejected

- **Better Auth.** Capable, but a second adapter path on the allow-list and a second set of protected files; one library keeps the protected surface small.
- **A hosted preview database** (a Neon branch per preview). Costs an account and would put an end user's data path outside the sandbox; PGlite keeps everything inside it.
- **A browser-driven smoke test** (Playwright in the sandbox). Several times the CPU of plain HTTP calls on a metered free share, for checks that HTTP already proves.

## Consequences

- `next-fullstack` joins `vite-react` and `next-app` as a vetted template; `STUDIO.fullStack` stays off until its red-team area (`studio-fullstack`) has the required cases at 0 succeeded attacks. Turned on in plan 3 Task 15 (2026-11-28) with `studio-fullstack` at 13 cases and `studio-code` at 30, 0 succeeded, and turned back off in the plan's review the same day: the template has never been installed, type-checked or built, and install, typecheck, build, test and smoke must all fit `SANDBOX_CPU.jobWallClockMs` (120 s). It goes back on only after `DELEGATE_SANDBOX=local pnpm --filter @delegate/runtime exec vitest run --config vitest.live.config.ts src/live/studio-templates.live.test.ts -t next-fullstack` passes and its wall clock is recorded below (or the job wall clock for server templates is raised to fit it). While it is off, a suggestion that asks for sign-in, accounts, payments or a database builds on `next-app`, and go-live answers 404.
- The template is larger than the others, so its writable roots and file counts are checked against the limits of the run's audience, not one fixed number.
- Visitors who go live own every secret; Delegate's copy says so before the pull request (`STUDIO_FULLSTACK_COPY.noSecrets`).

## Not verified (labelled in the product until checked live)

- That the Deploy Button's clone flow accepts a private repository; the fallback is the same variable list with "import this repository".
- Auth.js GitHub sign-in on a Vercel preview URL that changes per deployment.
- Measured on 2026-11-29 with `DELEGATE_SANDBOX=local` (a fresh npm cache per job): template 1.0.0 passed install, typecheck, build, test and smoke in 22.3 s of wall clock on a quiet 8-core machine (install 7.1 s, typecheck 1.7 s, build 7.0 s, test 3.3 s, smoke 1.9 s); template 1.1.0 passed in 45.7 s at a load average of about 16 (install 12.2 s, typecheck 3.8 s, build 15.0 s, test 3.6 s, smoke 6.5 s), and in 137.8 s and 180.2 s while the machine ran at a load average of 40 to 60 (install 52.6 s and 56.1 s, build 40.9 s and 61.8 s). `STUDIO.fullStack` is on. It has not run in Vercel Sandbox yet; there a job past `SANDBOX_CPU.jobWallClockMs` fails as timed out and the version is kept as failed, never as verified.
- Template 1.1.0 (2026-11-29) makes Delegate's hosted app users and Data API the default backend: the Auth.js Credentials provider signs people in through `appAuth()` from `lib/delegate-data.ts`, the starter page reads records through `dataClient()`, and `DELEGATE_DATA_URL` and `DELEGATE_DATA_KEY` are the variables a deploy needs. GitHub sign-in (`AUTH_GITHUB_ID`, `AUTH_GITHUB_SECRET`), a database of the visitor's own (`DATABASE_URL`) and Stripe Checkout (`STRIPE_SECRET_KEY`) are optional; checkout answers 503 with a plain reason until a key is set. The preview keeps the seeded preview user and the in-memory database. A project whose only version is a 1.0.0 scaffold starts its next change from the 1.1.0 template. Since plan Task 11 the sandbox runner passes a preview-only value (`delegate-preview-only-<name>-<random seed per job>`) for every declared variable to the typecheck, build, test, start and smoke commands, never to `npm ci`, and never into a report; the smoke step writes the harness to the sandbox work directory (outside the repository), the harness starts the template's own start command in its own process group, waits up to 30 seconds for an answer, runs the plan and stops the server. A failed smoke step fails the job with one `smoke` diagnostic per failed step. This path is covered by unit tests with a recording sandbox; it has not run against a real Next.js build yet.
