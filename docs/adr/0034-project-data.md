# ADR 0034: Project data, Data API and integrations

- Status: accepted
- Date: 2026-11-29
- Migration: `0041_project_data`

## Context

Every Studio project (kit or code) needs a working database its generated app can read and write, plus a place for the keys of the services that app uses (Stripe test mode, Resend, a model key, webhooks, an external Postgres). Delegate itself runs on one free Neon Postgres. The app connects as `delegate_app_login`, switches to `delegate_app` per transaction and every table has `FORCE ROW LEVEL SECURITY`. The production migrator is a non-superuser owner. Creating schemas or roles at runtime is not possible for the app login, and raw SQL from visitors must never run.

Two models were considered:

1. **One Postgres table per project table**, created at runtime through a `SECURITY DEFINER` function owned by `delegate_definer`.
2. **A typed JSONB row store**: one shared `studio_data_rows` table keyed by project and table, with per-table column definitions validated in code.

## Decision

We use the **JSONB row store** (option 2).

Option 1 needs `CREATE` on the schema at runtime for `delegate_definer`. The migrations deliberately grant that only between `SET ROLE` / `RESET ROLE` and revoke it afterwards. Every runtime table would also need its own RLS policies, grants, a `FORCE ROW LEVEL SECURITY` statement and erasure coverage, all generated from visitor-supplied names. That is DDL driven by untrusted input on a shared free database, and the non-superuser owner cannot do all of it safely.

Option 2 adds six ordinary tables in one reviewed migration, each with `FORCE ROW LEVEL SECURITY` and workspace policies like every other table:

- `studio_project_services`: one row per project. It has a foreign key to `studio_projects` or `studio_code_projects` (cascade) and holds the quota counters.
- `studio_data_tables`: name, column definitions (`jsonb`) and `public_read`.
- `studio_data_rows`: `data jsonb` plus `bytes`, set by trigger. A composite foreign key `(table_id, project_id, workspace_id)` makes a row unable to claim a table of another project or workspace.
- `studio_data_keys`: per-project API keys. Only the prefix and the SHA-256 hash are stored, and `key_hash` is not readable by `delegate_app`.
- `studio_project_secrets`: env vars sealed with SecretBox. The additional authenticated data is `studio-project-secret:{project}:{name}`, so a ciphertext cannot be moved to another project or name.
- `studio_project_integrations`: kind, non-secret settings, env names and the last test result.

### Validation

Column types are text, number, integer, boolean, date/time, JSON and reference, each with required, unique and default. They are validated with zod in `@delegate/studio` (`project-data.ts`) on every write:

- Unique columns are checked under a per-table advisory transaction lock.
- A reference must point to a row of the named table in the same project.
- A row that other rows reference cannot be deleted.

Filters, sorting and paging are parsed from the query string into a typed query. They become parameterised SQL over `data ->> name`; column names are only ever bound as parameters. No visitor SQL exists anywhere.

### Quotas

The limits are 20 tables, 10,000 rows and 10 MB per project. They are `CHECK` constraints on `studio_project_services`. Statement-level `SECURITY DEFINER` triggers owned by `delegate_definer` maintain the counters, using transition tables so there is one update per statement. The app login cannot write the counters, and concurrent writers serialise on the counter row, so the database enforces the quotas itself. A statement trigger also refuses writes once the shared database reaches the existing Studio storage ceiling.

### Retention

The data follows the 90-day workspace retention. Everything cascades from the project row, so the existing project expiry sweep and `delete_workspace_data` erase it, and the erasure test lists the new tables as erased by cascade.

### Data API

The Data API is served at `/api/data/v1/{project}/{table}[/{row}]`:

- **Authentication:** a Bearer key. `resolve_studio_data_key` checks the hash, that the key is not revoked, that the project is open (active and not expired) and that the creator is still an operator. The request then runs under RLS as that creator, scoped to the key's project. A key for another project gets 403. A missing or wrong key gets 401.
- **Public read:** tables marked public are read through the existing `delegate_public_reader` role, which has column-limited grants and RLS policies that only expose public tables of open projects.
- **CORS:** only the project's published origins are allowed: the Studio public origin plus the origins of its active embeds and deployments. Any other `Origin` gets 403.
- **Rate limits:** per key, per address for public reads, and per owner for the UI, through `take_studio_quota`.
- **Change events:** each insert, update and delete calls `emitDataChange`, which is the registration point for workflows.

### Builder

The code-tier planner (prompt v2) is told the project's tables and connected integrations, and may plan new tables. These are created when the build is accepted, meaning the finalise step committed a built version.

The templates ship `lib/delegate-data.ts`, which reads `DELEGATE_DATA_URL` and `DELEGATE_DATA_KEY`. In the sandbox those variables carry preview values, so generated apps fall back to an in-memory client offline. The local Drizzle/PGlite path stays for downloads. Project secrets are injected into sandbox jobs below the template's preview values, and the sandbox has no network after install. `projectEnv(projectId, scope)` opens them for the deploy step.

## Consequences

- No per-project indexes. A filter is a scan over at most 10,000 rows of one table, which is acceptable at this size. Unique checks are application-level under a lock rather than unique indexes.
- Column type changes are refused once a column holds values. The owner adds a new column instead.
- Integration tests make one real, minimal call through the SSRF guard: Stripe `GET /v1/balance`, Resend `GET /domains`, the model provider's models endpoint, a Slack, Discord or webhook test post, a GitHub user lookup and a Neon `select 1`. For non-Neon Postgres hosts only a public DNS check is possible, and the result says so.

## Addendum: app users and file storage (migration `0042_project_app_services`)

Generated apps also need sign-in for their own users and somewhere to put uploads. Both stay inside the same project boundary, keys and quotas.

### App users

- **Tables:** `studio_app_users` (unique email per project), `studio_app_sessions` and `studio_app_password_resets`. All cascade from `studio_project_services`, so retention and erasure work as before.
- **Passwords:** hashed with `node:crypto` scrypt (N=16384, r=8, p=1, 16-byte salt). The hash column is not readable by `delegate_app`; it is read only through the definer function `studio_app_password_hash`.
- **Tokens:** sessions are opaque `das_` tokens and reset links carry `dar_` tokens. Only their SHA-256 hashes are stored. Sessions last 30 days and reset links 30 minutes.
- **Requests:** a session token resolves through `resolve_studio_app_session`, which checks the session is not revoked or expired, the user is not disabled and the project is open. The request then runs under RLS as an operator of the project's workspace, chosen by `studio_app_actor`: the member who enabled the project's services, otherwise the project's creator.
- **Endpoints:** `/auth/signup`, `/auth/signin`, `/auth/me`, `/auth/signout` and `/auth/reset[/confirm]` sit under the project's Data API. They are rate limited per address, and sign-in also per email. Unknown emails are checked against a dummy hash, so response timing does not reveal accounts.
- **Password reset:** only when the Resend integration holds both a key and a from address. The link must point at one of the project's published origins.

### Row ownership

`studio_data_tables.owned_rows` makes a table's rows belong to app users, and `studio_data_rows.owner_id` references `studio_app_users` with cascade. A session token reaches only its own rows in such tables, and only those. The project key still sees every row.

The owner filter is applied in the store's SQL rather than in RLS. RLS identifies workspace members, not app users, so this check lives in the one code path that serves session tokens, and it has tests for list, get, update and delete across two users.

### File storage

- **Tables:** `studio_app_buckets` and `studio_app_files`. File contents are kept as `bytea`.
- **Quotas:** a CHECK limits each file to 5 MB. The project's 25 MB and 2,000 files are CHECK constraints on counters that definer statement triggers maintain, like the row quotas. The storage ceiling guard also covers files.
- **Ownership:** buckets can be marked public read, which is served through `delegate_public_reader`, or as holding files owned by the signed-in app user.
- **Serving:** files are always served with `nosniff` and `Content-Security-Policy: default-src 'none'; sandbox`. Only raster images are shown inline; every other type downloads as `application/octet-stream`, so an uploaded HTML or SVG file can never run on Delegate's origin.
- **Size limit:** Vercel limits a request body to 4.5 MB, so uploads near 5 MB need a deployment without that limit.

## Addendum: backend controls (migration `0043_project_backend_controls`)

- **Origins:** `studio_data_origins` also trusts the hosted app's URL, the URLs of ready own-Vercel deploys and verified custom domains. Domains live in `studio_project_domains`, synced from Vercel whenever the owner lists them, so a browser app on the project's own sites can call the Data API and password reset links can point there. The list is per project and never `*`.
- **Keys:** a key is `read_write` or `read`, and can be limited to named tables (then it cannot reach storage). `resolve_studio_data_key` returns both, and the Data API enforces them. Renaming a table renames it in key lists.
- **Public insert:** `studio_data_tables.public_insert` lets anyone add one row without a key, 30 an hour per address, without reading rows back. It is how a static site takes a sign-up or contact form without shipping a key.
- **Public read with owned rows:** public read means every row for everyone, signed in or not; owned rows then governs who may change a row.
- **Sign-ups:** `studio_project_services.app_signups` is `open`, `invite` or `closed`; `studio_app_invites` holds invited emails, each consumed by one sign-up in the same transaction. Delegate does not verify email ownership: there is no free way to send mail.
- **Owner queries:** owners can run one read-only `SELECT`/`WITH` query over their own project's tables. The query never sees Delegate's tables: the project's rows are loaded under RLS and passed to the statement as JSON, which becomes one CTE per table, and the statement runs as `delegate_data_query`, a role with no table privileges, with `search_path = pg_catalog`, `transaction_read_only`, a 4-second `statement_timeout` and a rollback at the end. A lexical check runs first and allows only an allow-list of side-effect-free functions and casts, so `set_config`, advisory locks, catalog names and dollar quotes never reach Postgres. Visitors still never run SQL.
- **Analytics:** `record_studio_app_view` counts page views, paths and script errors per day for hosted apps (a same-origin beacon), static deploys made while analytics is on, and static embeds (counted when served). Visitors are counted once a day by a hash of address and browser with a daily salt that is deleted the next day; no address or cookie is kept. Rows go after 90 days and cascade from `studio_project_settings`.
