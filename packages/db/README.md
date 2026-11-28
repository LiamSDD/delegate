# @delegate/db

Drizzle schema, migrations and row-level security for Delegate. Postgres enforces tenant isolation, append-only logs and approval rules itself, so a bug in the app cannot turn into a cross-tenant read or a forged audit trail.

## Roles and connection strings

The migration owner and the app never share a connection. The app logs in as a role that owns nothing and can only act after `SET ROLE delegate_app`.

| Role | Login | Purpose |
|---|---|---|
| migration owner (e.g. Neon `neondb_owner`) | yes | Runs migrations and owns every table. RLS is `FORCE`d, so this role sees **no rows** through normal queries. It never serves requests. |
| `delegate_app_login` | yes | The app's connection identity. `NOINHERIT`, member only of `delegate_app`, owns nothing. On its own it has no table privileges. `RESET ROLE` drops it back to zero access, not to the owner. |
| `delegate_app` | no | Carries every grant and RLS policy for tenant traffic. `withTenant()` does `SET LOCAL ROLE delegate_app` and sets `app.user_id` per transaction. |
| `delegate_definer` | no | Owns the `SECURITY DEFINER` functions. It has narrow grants plus `*_definer_*` policies on the tables those functions touch. Not a table owner, and no login role is a member. |
| `delegate_system` | no | Marker role. `record_audit()` entries with `actor_type` `system` or `agent` only succeed when the **session** login is a member. Grant it to the background worker's login, never to `delegate_app_login`. |
| `delegate_maintenance` | no | The only role (besides the owner) allowed to call `purge_expired_demo_runs()`. Grant it to the cron login. |

Environment variables, for the root `.env.example`:

```bash
# App traffic: pooled URL for delegate_app_login (never the owner).
DATABASE_URL=postgres://delegate_app_login:<password>@<pooled-host>/<db>?sslmode=require
# Migrations: direct URL for the owner role. Read by drizzle.config.ts.
DATABASE_URL_UNPOOLED=postgres://<owner>:<password>@<direct-host>/<db>?sslmode=require
```

`drizzle.config.ts` reads `DATABASE_URL_UNPOOLED` and falls back to `DATABASE_URL`. Always set `DATABASE_URL_UNPOOLED` when migrating; the app login cannot run migrations.

Migrations create the roles without passwords, so nothing secret lives in SQL. After the first migration, as the owner:

```sql
ALTER ROLE delegate_app_login PASSWORD '<from your secret manager>';
-- optional, for the background worker and the retention cron:
CREATE ROLE delegate_worker_login LOGIN NOINHERIT PASSWORD '...';
GRANT delegate_app, delegate_system TO delegate_worker_login;
CREATE ROLE delegate_cron_login LOGIN NOINHERIT PASSWORD '...';
GRANT delegate_maintenance TO delegate_cron_login;
```

The migration owner needs `CREATEROLE` (Neon's owner role has it). Migration `0000` grants `delegate_definer` to the owner so that it can hand function ownership to that role.

## Write paths that bypass plain DML

| Operation | How | Rules enforced in the database |
|---|---|---|
| Resolve an approval | `resolveApproval(tx, id, "approved" \| "rejected")` → `resolve_approval()` | `delegate_app` has no `UPDATE` on `approvals`. Caller must be operator+ and a human (`member`/`guest`, not `agent`). The approval must be `pending`. `resolved_by = app.user_id` and `resolved_at = now()`. An operator cannot **approve** an action on a run they created; owners and admins can, and anyone allowed to resolve may **reject**. Writes an `approval.approved`/`approval.rejected` audit row. A trigger keeps `action`, `run_id`, `step_id`, `workspace_id` and `requested_at` immutable, and stops resolved approvals from changing or re-opening, even for the owner. |
| Write the audit log | `recordAudit(tx, entry)` → `record_audit()` | No direct `INSERT` for `delegate_app`. `actor_id` always comes from `app.user_id`. `user` entries need workspace membership. `agent` entries need `delegate_system` on the session login and an agent identity. `system` entries need `delegate_system` and store `actor_id = null`. `policy_id`/`approval_id` must belong to the same workspace. |
| Add usage to a run | `addRunUsage(tx, runId, usage)` → `add_run_usage()` | Non-negative deltas only; operator+. A trigger rejects any decrease of `runs.totals`. |
| Read a user's email | `visibleUserEmail(tx, userId)` → `visible_user_email()` | `users.email` has no column grant for `delegate_app`. Returns the email to the user themselves and to owners/admins of a workspace the user belongs to; otherwise `null`. |
| Append a run event | `appendRunEvent(tx, event)` | Validates `{type, payload, stepId, agentId}` against `@delegate/runtime`'s `RunEventSchema`. Locks the run row with `SELECT ... FOR UPDATE` under RLS (operator+ only) before computing `seq`. A caller who cannot write the run gets `RunNotWritableError` and takes no lock. |
| Create a visitor's workspace | `createGuestWorkspace(db)` → `create_guest_workspace()` | Takes no arguments. Runs as `delegate_app` (no `app.user_id` needed) and inserts an anonymous visitor (`kind = guest`, display name "Visitor"), an org with a random slug, a workspace named "Workspace" (`is_demo`, 90-day retention since migration `0026`) and the owner membership in one transaction. `delegate_app` still has no `INSERT` on `users`, `orgs` or `workspaces`; only `delegate_definer` does, through `*_definer_insert` policies (migration `0003`). Rate limiting stays in the app (per browser workspace and per IP). |
| Purge demo data | `purgeExpiredDemoRuns(conn)` → `purge_expired_demo_runs()` | See retention below. |

`runs` column privileges for `delegate_app`: `INSERT` plus `UPDATE (status, started_at, finished_at)`. The insert policy forces `created_by = app.user_id` (also the column default) and zero `totals`. A trigger keeps `budget`, `mission`, `input`, lineage and `prompt_versions` immutable for everyone.

`members`: a trigger keeps at least one owner per workspace. It blocks deleting or demoting the last owner, including through `DELETE FROM users`. It does not block deleting the workspace itself.

## Retention

No-login workspaces (`is_demo`, the kind `create_guest_workspace()` makes for every visitor; the column and function names predate the open-access decision and stay) keep data for at most 90 days. `CHECK (NOT is_demo OR retention_days <= 90)` (`workspaces_demo_retention_max_90_days`, migration `0026`) holds, and the trigger defaults them to 90. Migration `0026` moved existing workspaces still on 7 days to 90 and recomputed the expiry of their live Studio and code projects and saved model keys from their creation time; anything already past its old expiry stays expired. Those tables are `FORCE ROW LEVEL SECURITY` with no policy for the migration owner, so the migration lifts `FORCE` on `workspaces`, `studio_projects`, `studio_code_projects` and `model_credentials` inside its transaction, raises an exception if any workspace is still on 7 days, and forces RLS again before it commits (tested as an owner without `BYPASSRLS` in `open-access-retention.test.ts`). `purge_expired_demo_runs()`:

1. Collects runs of those workspaces older than `retention_days`, plus every fork of them. A fork cannot be replayed without its parent's events, so `runs_parent_run_fk` cascades.
2. Deletes demo-workspace `audit_log` rows older than `retention_days`, and rows tied to approvals of the doomed runs. **Decision:** these audit rows follow the same retention as the workspace's data, because the UI promises runs are kept for 90 days and then deleted. Non-demo audit rows are never purged.
3. Deletes the runs. `run_events`, `artifacts`, `approvals` and `memories` go by `ON DELETE CASCADE`.

The append-only triggers on `run_events` and `audit_log` allow a `DELETE` only when the transaction-local setting `delegate.retention_purge = on` is set **and** the call stack (`PG_CONTEXT`) is inside `purge_expired_demo_runs()`. A session that sets the setting itself, owner included, is still rejected. `UPDATE` and `TRUNCATE` are never allowed. Deleting a workspace that still has run events or audit rows is therefore refused by the append-only triggers. `delete_workspace_data()` erases a workspace on request; otherwise workspaces kept in a browser shed their data through the purge.

`run_retention_sweep()` (migration `0013`) is the one call a scheduler needs: it runs `purge_expired_demo_runs()`, marks expired share links, deletes expired Studio projects and prunes old quota windows. It takes no arguments and only removes data already past its stated retention, so `delegate_app` may execute it (no second login, no extra secret); `delegate_maintenance` may too.

## Run event types

`run_events.type` is checked by shape, not by list: `run_events_type_known` is `type ~ '^[a-z][a-z0-9_]{0,31}(\.[a-z][a-z0-9_]{0,31}){1,3}$'` since migration `0013`. Which types exist is decided in one place, `RUN_EVENT_TYPES` in `@delegate/runtime`, and enforced on the only write path: `appendRunEvent()` parses every event with the runtime's `RunEventSchema` before the insert. A new event type therefore needs no migration, and a deploy never waits for one. `src/event-types-parity.test.ts` fails if a later migration narrows the constraint back to a list.

## Studio (migration 0013, ADR 0017)

| Table | What it holds | `delegate_app` may |
|---|---|---|
| `studio_projects` | One row per project: head version, the one active run, expiry | select, insert, update `name, archetype, status, active_run_id, updated_at` |
| `studio_versions` | Immutable versions with the project spec (a projection of the run's `studio.unit.settled` events) | select, insert |
| `studio_blobs` | Content-addressed uploads (CSV datasets), at most 256 KB each | select, insert |
| `studio_publications` | Share links | select only |
| `studio_reports` | Abuse reports | select `reason, created_at` only |
| `studio_ai_keys` | Publishable AI keys as prefix + SHA-256 | select (never `key_hash`), insert, update `revoked_at` |
| `studio_usage` | Durable quota counters, one row per scope and subject, with the end of their window | nothing |
| `studio_totals` | One row: the bytes Studio stores (version specs as text, plus datasets), kept by triggers | nothing |
| `studio_denied_identities` | GitHub user ids that may no longer publish | nothing |

Rules the database enforces itself:

- **Caps.** A trigger sets `expires_at` (demo workspaces: `retention_days`; others: none) and caps active projects per workspace (3 without a connected GitHub user, 10 with one, 50 otherwise). Versions are capped per project (20, or 40 with a connected GitHub user), numbered without gaps, and must come from a `studio` run of the same workspace. The spec must name its own project and stay under 128 KB as text (`STUDIO_LIMITS.specBytes`), 48 KB without a connected GitHub user. A version equal to its parent is refused (`studio version is unchanged`), except the first built version after a scaffold. At most 6 stored dataset tables per project.
- **Storage is a ceiling, not a report.** `studio_storage_bytes()` reads the counter in `studio_totals`. Every version and dataset insert in a demo workspace calls `studio_require_storage()`: refused with SQLSTATE `53100` when the counter passes 90% of 150 MB without a connected GitHub user (100% with one), when `pg_database_size()` passes 430 MB (this covers run events, indexes and every other table), or when workspaces without a connected GitHub user together have stored 40 MB that day.
- **The head only moves by inserting a version.** `head_version_id` and `expires_at` have no column grant for the app.
- **Publishing is a function.** `publish_studio_version()` requires operator+ on the project; a connected GitHub user who is not in `studio_denied_identities`; no suspended link for this project or spec; a version with this spec hash (and, when the kit version is the version's own, this output hash); a `studio-ship` run of that workspace that is neither a fork nor a child; an `approvals` row of that run resolved to `approved` through `resolve_approval()` whose action names the same spec and output hash; and, in the append-only event log, a `studio.ship.requested` for exactly these hashes and this kit version plus a `studio.ship.decided` that is `approved` by a `member` or `guest`. One approval publishes once. At most 3 live links per workspace and per GitHub user across workspaces, 6 new links a day; expiry at most 30 days and never past the project's own expiry.
- **Anonymous reads go through `SECURITY DEFINER` functions**: `resolve_studio_publication(slug)` (live, unexpired, project active; returns the kit version the approval saw), `resolve_studio_publication_blobs(slug)` (only the dataset tables that version names), `report_studio_publication()` (three distinct reporters suspend a link; at most 50 reports are stored per link), `resolve_studio_ai_key(prefix, hash)`.
- **Takedown and restore.** `takedown_studio_publication(slug, reason, deny_author default true)` suspends the link, and by default denies its GitHub user and suspends that user's other live links. `restore_studio_publication(slug, allow_author default false)` sets a suspended link live again and clears its reports. Both are executable by `delegate_maintenance` and the owner only; `revoke_studio_publication(id)` by operators of the workspace. Nothing lets the app set a link back to `live`.
- **Quotas.** `take_studio_quota(scope, subject, window_seconds, limit, cost)` is one atomic upsert, so limits hold across function instances; a refused take writes nothing. `take_studio_quotas(jsonb)` takes up to 8 scopes together or none of them, so a caller over its own limit never consumes a shared window.
- **Workspace erasure.** `0013` replaces `delete_workspace_data()` from `0012`: it deletes the workspace's `studio_projects`, and their versions, datasets, AI keys, share links and reports go by cascade (the receipt counts each). `studio_usage`, `studio_totals` and `studio_denied_identities` carry no workspace id and are not touched: quota windows expire within a day, the byte counter is decreased by the delete triggers, and a denied GitHub identity stays denied.
- **Continuation.** `studio_continuation_target(run_id)` returns the workspace and owner of a `studio` run only while its log ends in a yield marker; `list_stalled_studio_runs(limit)` lists at most 20 unfinished Studio runs whose lease has expired. A wake-up names a run id and nothing else.

## Run status and JSON columns

- `run_status` is exactly the runtime's `RunStatus`, so `runs.status` can always be rebuilt from `foldRun(run_events)`. There is no `pending`/`cancelled`: no runtime event produces them.
- `approval_status`: `pending | approved | rejected | expired`, matching the runtime's `approval.resolved` resolutions.
- `document_classification` matches `@delegate/policy`'s `DATA_CLASSIFICATIONS` (adds `restricted`).
- `runs.budget` is `{ maxTokens?, maxMicroUsd? }` (runtime `BudgetLimits`). `runs.prompt_versions` is `{ [slug]: positive int }` (evals `PromptVersionsSchema`).
- Parity tests in `src/enum-parity.test.ts` and `src/event-types-parity.test.ts` fail when either side drifts.

## Tests

`pnpm --filter @delegate/db test` runs every migration into an in-process PGlite (Postgres 19) per file. Tests that matter for production identity use `asAppLogin()`, which does `SET SESSION AUTHORIZATION delegate_app_login`, so `RESET ROLE` and `session_user` checks behave as they do behind a real login. Limits of PGlite:

- One connection, so no real concurrency. The 20-append test checks ordering only. The row lock is asserted through `pg_locks` and `xmax` instead. The last-owner advisory lock and the `FOR UPDATE` in `resolve_approval()` are not exercised under contention.
- The harness connects as superuser `postgres`, which bypasses RLS and passes every `pg_has_role` check. Fixtures rely on that. Anything that depends on the session identity must be tested through `asAppLogin()`/`asSessionRole()`.
- `RESET SESSION AUTHORIZATION` does not restore `postgres` in PGlite, so the helpers use `SET SESSION AUTHORIZATION postgres`.
- Neon-specific behaviour (role creation through the console, `neon_superuser`, PgBouncer transaction pooling with `SET LOCAL`) is not covered.

## Commands

```bash
pnpm --filter @delegate/db db:generate   # after schema changes; custom SQL lives in 0000, 0002 and the tail of 0003
pnpm --filter @delegate/db db:check      # drizzle-kit check: journal and snapshots consistent
pnpm --filter @delegate/db db:migrate    # uses DATABASE_URL_UNPOOLED (owner)
```
