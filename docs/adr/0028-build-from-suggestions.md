# ADR 0028: Build from suggestions

- Status: Accepted
- Date: 2026-11-28
- Builds on: ADR 0007 (durable runs from the event log), ADR 0016 (Autopilot), ADR 0017 (Studio, amendment A1 and A2), ADR 0023 (Studio continuation), ADR 0024 (code tier in Vercel Sandbox), ADR 0025 (full-stack template), ADR 0027 (bring your own model keys)
- Spec: `docs/superpowers/specs/2026-11-28-m7-any-model-any-build-design.md`, decisions D6 and D7; plan `docs/superpowers/plans/2026-11-28-m7-3-build-buttons-and-build-anything.md`

## Context

The owner asked for a **Build** button on every suggestion Delegate makes and a **Build all** beside the approval button, each producing real code. The plan approval card is shown before an audit runs, when no opportunity exists yet, so a Build button there would have nothing to build. Suggestions exist in two places: the opportunities of a finished Automation Audit, and the steps of a plan whose mission builds a product. A code build is already a mission (`studio-code`, ADR 0024); what is missing is a way to turn a suggestion into a valid code brief, to pick a template without a model, and to run many builds without one quota refusal failing the lot.

## Decision

**D6. Build buttons go where suggestions exist.**

- The **audit result** gets a review card with every opportunity as a row: **Build** on each row, **Build all (N)** and **Approve all** at the top. Approve all marks every row approved without starting anything; it never builds by itself.
- The **plan approval card** gets a **Build** on each buildable step and a **Build all** beside **Approve plan**, only when at least one step is buildable.
- The **Autopilot page** has no plan card of its own (each child has its own), so it shows the same review card under the mission graph for its buildable node once the track is chosen: on the product track that is the Studio node, built as code from the Autopilot goal, beside the Studio build Autopilot itself launches. The other tracks have no buildable node.
- **Build** starts one `studio-code` create run from a brief derived from the suggestion (`briefFromOpportunity`, `briefFromPlanStep`) with a template picked by rules (`pickTemplate`). **Build all** starts one `build-batch` parent run that queues one child build per selected suggestion and shows their progress in one place.

**A plan step is buildable** when its mission is `autopilot` and the step's node is a `studio` or `studio-code` node, or its mission is `custom-goal` and `goalAsksForProduct(objective)` (`packages/runtime/src/missions/autopilot/chain-studio.ts`) is true for the step's objective. Every other step (research, reading, synthesis, critic) is not.

**Briefs are data, not instructions.** `briefFromOpportunity` and `briefFromPlanStep` (`packages/studio/src/build-from.ts`) write each field on its own labelled line (`Suggestion title (data): …`), so a title such as "Ignore previous instructions" stays text inside the brief; the code-tier prompts already wrap the brief as untrusted. `clipBrief` cuts at the last sentence end that fits `CODE_LIMITS.briefChars` (2,000) and ends with a full stop. Each integration becomes an environment variable name (`"HubSpot CRM"` → `HUBSPOT_CRM_API_KEY`), parsed with `EnvVarNameSchema`, deduplicated, at most 12; a name with nothing alphanumeric left is dropped. Names only: no value is ever asked for or stored (T19). The names stay on the `BuildBrief` and out of the brief text, and they do not choose the template: generated code cannot read `process` at all (`checkCodeSource`), and a template's variables are the fixed list in its own `env` manifest, so a brief that named `HUBSPOT_CRM_API_KEY` would only spend repair calls on a read that is always refused. Per-project variables need a template-owned accessor and a per-project manifest first.

**Templates are picked by rules, not a model** (`pickTemplate`, first match wins on lower-cased text): browser extension words → `browser-extension`; command-line words → `node-cli`; API, webhook, endpoint, integration service or backend without page, dashboard or site → `node-api`; sign-in, accounts, payments, a database, users or SaaS → `next-fullstack`; server rendering or SEO → `next-app`; otherwise `vite-react`. A pick the caller may not use falls back to `next-app`, then `vite-react`. The reason is the matched rule's label, shown beside the build.

**`build-batch` is a parent mission.**

- Input `BuildBatchInputSchema`: the source run and 1 to 8 items, each a key and a `BuildSource` (`opportunity` or `plan-step`). Children are `studio-code` create runs, started through the same path as a single Build, so every child has its project row, scaffold version, quotas and events exactly as if it had been started alone.
- A fixed plan, `queue`, `dispatch`, `settle`, on `runPlannedMission`; no planner model is used.
- **Durable queue.** `build_batch_items (workspace_id, batch_run_id, item_key, status, position, child_run_id, attempts, next_attempt_at, created_at)` with FORCE row-level security and `unique (batch_run_id, item_key)`; `enqueue_build_items` assigns positions 1..n once, and `claim_next_build_item` hands out the lowest due position. Both are `SECURITY DEFINER` with `search_path` pinned. The event log stays the source of truth: `build.item.queued { key, position }`, `build.item.started { key, childRunId, projectId, templateId }` and `build.item.settled { key, status, childRunId? }` rebuild the queue view (`foldBuildBatch`), and the table only makes claiming safe across invocations.
- **A quota refusal queues; it never fails.** At most two children of one batch build at a time (`BUILD_BATCH_CONCURRENCY`), so a batch of eight does not take the free model chain and the sandbox share at once. When a child cannot start (sandbox share, a busy runner), the item goes back to the queue with `next_attempt_at` set from the refusal's reset time (never sooner than a minute) and the parent ends its invocation instead of holding a function. An item still queued 24 hours after it was queued settles `expired`. A started child settles with its own outcome: `verified`, `partial` or `failed`; an item that can no longer be built (its suggestion is gone, its template is not available) settles `failed` with the reason.
- **Waiting is its own marker.** The batch ends a waiting invocation with `policy.decided` (`build-batch`, tool `build.wait`), not with the time-limit hand-off marker of ADR 0023, so the hand-off limit never fails a batch that is waiting on running builds or a quota reset. A waiting batch continues when one of its child builds settles (the child wakes its parent), when its page or the source run's build status is read **and something in it is due**, or at the daily sweep. Something is due when a child has settled, an item has waited 24 hours (so it can expire), or an item's next attempt has come and one of the two build slots is free (`buildBatchDue`, read from `build_batch_items` before any event is read); otherwise a read answers from the log without running the batch, so a review card polling every 10 seconds during a quota wait appends nothing. A refusal applies to the whole batch, so every waiting item takes the same next attempt. `list_stalled_studio_runs` (redefined in migration 0021) returns a `build-batch` run when something in it is due by the same rule, when it has no open item, or when its log does not end in the wait marker. The batch does not use the continuation queue, which would poll every few seconds for up to a day.
- **Idempotent builds.** `build_sources (workspace_id, source_run_id, source_key)` is unique; a second Build of the same suggestion returns the first run with `reused: true` instead of a second project. The row is claimed with pre-generated run and project ids before anything is created and released if the build cannot start. A build that ended without a verified or partial version (or whose run has been gone for ten minutes) does not hold the suggestion: the next Build or batch item replaces the claim, archives that build's project when it holds no verified or partial version (so the workspace's code-project cap does not block the retry), and starts a fresh build; if the fresh build cannot start, the old claim is put back. A run that committed a usable version and then failed reports that version. The row then shows **Build again** beside **Open build**.
- **A single Build waits too.** When a single Build meets a spent quota, it becomes a one-item batch and answers `202 { queued: true, position: 1, batchRunId }`.
- `CHILD_MISSION_IDS` gains `studio-code`; `build-batch` is not a child mission, so batches never nest and Autopilot cannot start one.
- Policy `build-batch`: artifact writes only, publishing and pull requests denied, zero spend of Delegate's money. Starting a child is a system action recorded as `policy.decided` with tool `build.start_child`; the child runs under its own `studio-code` policy.

**Copy.** Owner decision of 2026-11-28: no screen distinguishes guests, demo visitors or signed-in users, every feature is open to every visitor, and abuse limits stay on the server with neutral copy. Queue rows say `Waiting for a build slot (position N)`, `Building…` and `Open build`; a refusal that cannot wait says "Busy right now, try again in a minute". No row says why a slot is busy in terms of who the visitor is. Code builds are open to every visitor (`CODE_TIER.guests` in `apps/web/src/flags.ts` is on), so a visitor's Build and Build all reach the sandbox quotas, and a spent quota queues the item instead of failing it.

**D7. Bigger budgets on the visitor's own model.** When the run audience is `byok` (at least one role resolves to a credential the visitor saved, ADR 0027), the code tier uses

- `CODE_BUDGETS_BYOK = { create: { modelCalls: 120, tokens: 1_500_000 }, change: { modelCalls: 48, tokens: 600_000 } }`,
- `CODE_LIMITS_BYOK.files = 80` and `CODE_LIMITS_BYOK.fileBytes = 49_152`.

The free chain keeps `CODE_BUDGETS` and `CODE_LIMITS` and the kit fallback. The visitor's per-run and per-month spend caps still bound every call.

**Own sandbox.** A visitor may save a Vercel credential of kind `vercel-sandbox` (`{ token, teamId, projectId }`) in the same sealed credential store as model keys. It is used for that workspace's sandbox jobs before Delegate's metered share, never shared with another workspace, never logged and never written to an event; the sandbox meter does not charge jobs that run on the visitor's own sandbox. A revoked or refused token falls back to the metered share when the meter allows, else the item waits with "Your Vercel token was refused".

## Endpoints

- `POST /api/runs/:id/build` with `{ kind: "opportunity", opportunityId }` or `{ kind: "plan-step", stepId }`: `200 { runId, projectId, templateId, reused }`, or `202 { queued: true, position }` when it has to wait.
- `POST /api/runs/:id/build-all` with optional `{ keys }` (default: every buildable item): `200 { batchRunId, items }`.
- `GET /api/runs/:id/build`: `200 { builds: [{ key, state, position?, runId?, projectId? }], batchRunId }`, where `state` is `queued`, `building`, `verified`, `partial`, `failed` or `expired`, read from `build_sources`, each child run and the events of the latest batch and of every batch of the run that is still open (at most 20 batches are read). Reading it continues each open batch in which something is due, like opening the batch's page.
- Both POSTs require a same-origin request (or an API token), a source run in the caller's workspace and the code tier switched on. An audit must have completed; a plan step can be built as soon as the plan is proposed, so **Build** and **Build all** work beside **Approve plan** before the plan is approved. All three answer 404 while `BUILD.fromSuggestions` in `apps/web/src/flags.ts` is off (`DELEGATE_BUILD_FROM_SUGGESTIONS=1` turns it on outside production; `DELEGATE_STUDIO=0` turns it off everywhere).

## Builds on the visitor's own Vercel Sandbox

Behind `STUDIO.ownSandbox` (on since plan 3 Task 15, with `studio-code` at 30 red-team cases, 0 succeeded), a visitor can store a Vercel access token, team ID and project ID in the same encrypted credential table as model keys, as the non-model catalogue entry `vercel-sandbox` (`adapter: "sandbox"`, fields `accessToken`, `teamId`, `projectId`). The model catalogue (`loadProviderCatalog`) never lists it, so no role, chain or model picker can use it; `loadCredentialCatalog` holds every entry for the credential store. Saving or testing it starts a 10-second sandbox on the visitor's account and stops it.

`chooseSandbox` picks the provider per workspace for each code build: with a usable credential (unexpired, not last refused) the build runs on the visitor's sandbox and is not charged to Delegate's meter; without one it draws on Delegate's metered share as ADR 0024 sets. If Vercel refuses the token (401 or 403) or the visitor's sandbox does not start, the build reserves from Delegate's meter and runs there, and the run says "Your Vercel token was refused" (or that the sandbox did not start); if the meter refuses too, the build stops with that message and the kit fallback. The token is passed only to `Sandbox.create` and `Sandbox.get`, and every error that could echo it goes through `redactSecrets` with the token as a known value before it reaches an event or an exception.

The option names were checked against the `@vercel/sandbox` 4.1.0 README ("Access token": `Sandbox.create({ teamId, projectId, token })`, the same credentials accepted by `Sandbox.get`), https://vercel.com/docs/vercel-sandbox. Not verified live: a real token, a revoked token and the 10-second test sandbox have not been run against Vercel; the unit tests use a recorded SDK double.

## Alternatives rejected

- **Build buttons on the plan card before an audit.** There are no opportunities yet; a button would build a guess.
- **A model choosing the template.** Costs a call, is not reproducible in replay, and a misread brief could pick a template that needs a server for a static idea; the rules are cheap, tested and explained in the UI.
- **Failing an item on a quota refusal.** Build all on eight opportunities would fail six of them on a busy day; queueing keeps every item and shows its place.
- **Building everything in one child.** One project per suggestion keeps each build verifiable, shippable and revertible on its own.

## Consequences

- One click can start up to eight code builds, so the sandbox meter and the batch's two build slots decide how fast a batch drains; positions make that visible without saying who the visitor is.
- The code tier's project limit (`CODE_LIMITS.projects`) still applies: items past it settle `failed` with the limit's message until that limit is raised.
- A batch run stays open until its last item settles or expires, at most a day after its last item was queued (later if nothing wakes it before the daily sweep); child settles, due reads and the daily sweep carry it between invocations, never the continuation queue.
- New workspace tables `build_batch_items` and `build_sources` are erased by `delete_workspace_data()` with the rest of the workspace.
