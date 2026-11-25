# ADR 0017: Studio, from an idea to a working site or app

- Status: Accepted
- Date: 2026-11-26
- Builds on: ADR 0002 (quarantined reader), ADR 0003 (zero-cost model routing), ADR 0006 (planner, orchestrator, critic), ADR 0007 (durable runs from the event log), ADR 0008 (retrieval without paid embeddings), ADR 0009 (fork, replay, compare), ADR 0011 (Ship-a-PR approvals and pinned bytes), ADR 0013 (playbooks), ADR 0014 (connections), ADR 0016 (Autopilot)
- Inputs: three independent proposals (product, systems and zero cost, security and abuse); this record chooses between them where they disagree
- Plan: `docs/plans/m6-plan.md` (owner), `docs/plans/m6-workstreams.json` (engineers)

## Context

Milestone M6 adds **Studio**: a visitor describes a website or web app, Delegate produces a real, working, good-looking one that they can preview live, change by asking, plug AI into, verify with evidence, and ship. It has to chain with the existing missions and be callable over MCP and REST.

The constraints are binding and they shape every decision below.

1. **Zero cost.** Vercel Hobby functions run for at most 300 s ([Vercel functions limits](https://vercel.com/docs/functions/limitations): "Hobby: 300s default and maximum"). Neon free Postgres; the brief budgets about 0.5 GB (Neon lists 1 GB per project today, [Neon plans](https://neon.com/docs/introduction/plans); we plan against the smaller figure). Free NVIDIA-hosted models through the role chain at about 40 requests a minute. No new account, secret or required variable.
2. **Mid-size models.** In production the first model of the chain is often unavailable, and the second failed a 6,000-token JSON synthesis twice and took a whole run with it. A builder that asks a free model to write an app freehand fails in the demo.
3. **Generated output is untrusted**, guests are anonymous, and hosting visitor pages under our host name is a phishing and spam vector.
4. **Everything is a run**: typed events, foldable state, replay, fork, compare, policy decisions and approvals for side effects, playbooks, red-team cases at 0%, evals with intervals.
5. **Honest product** and **main stays shippable**: unfinished surface sits behind code constants in `apps/web/src/flags.ts`.

All three proposals agree on the central idea and so does this record:

> **Models never write files.** They choose blocks from a vetted, original kit and fill typed slots, one small unit at a time. A pure compiler turns the resulting project spec into static files. Untrusted code becomes untrusted data rendered by trusted code.

## Decision

### 1. Journey, information architecture and names

- The surface is **Studio**. `/studio` lists projects and takes a description; `/studio/[projectId]` is the workbench; `/s/[slug]` is a shared page. A **project** is a chain of immutable **versions**.
- Two missions. **`studio`** builds (`mode: "create"`) or changes (`mode: "change"`) a project; one run yields exactly one version. **`studio-ship`** publishes a share link or opens a pull request; it is the only mission that holds a side-effect capability. Shipping is a separate mission so that an Autopilot child, an MCP caller or a change request can never publish by accident: `studio` is in `CHILD_MISSION_IDS`, `studio-ship` is not.
- Studio runs start through Studio endpoints (`POST /api/studio/projects`, `POST /api/studio/projects/:id/changes`), not through `POST /api/runs`: a Studio run needs project bookkeeping (project row, the one active run, the parent version, quotas) that the generic endpoint does not do, and `CreateRunRequestSchema` stays untouched for the REST v1 work. Once started, a Studio run is an ordinary run: `/runs/:id`, the event stream, trace, replay, fork and compare all work.
- Workbench: left, the thread of requests, each collapsing into a version card; centre, the live preview with device widths and select mode (click a block to scope the next request to it); right, tabs for Checks, AI, Ship, Files and the run trace. Theme, reorder, delete and inline text edits are **direct edits**: a `change` run that carries typed operations instead of words and calls no model.
- The home input gains a fourth detected kind, `build`. Audits and goal briefs gain a "Build a site from this" action; Autopilot gains a product track (goal, brief, `studio`), passing the brief's cited facts as a typed content pack.
- Interfaces: MCP tools `studio_build`, `studio_change`, `studio_get`, `studio_files` (registered only when the backend offers Studio); REST under `/api/studio/**`, mirrored under `/api/v1/studio/**` after integration with ADR 0018.

### 2. What can be built

- Eight **archetypes** in a closed enum, grouped in four kinds: site (`landing`, `business`, `portfolio`), docs (`docs`), dashboard (`dashboard`), app (`tracker`, `directory`, `intake`). The enum is the playbook key (`studio:<archetype>`) and the eval stratum.
- **One file model.** A project is a `ProjectSpec` (`packages/studio/src/spec.ts`): theme choice, pages of blocks with typed slots, collections with seed rows, datasets, an assistant setting, AI features, and the requirements the visitor asked for with their status. Blocks, variants, themes and icons are ids from a **kit catalogue**; slot kinds are a closed list (`text`, `longtext`, `link`, `enum`, `number`, `boolean`, `icon`, references, `list`). There is no HTML slot and no slot that takes code.
- **Canonical output is static and build-free**: one HTML file per page, one stylesheet, one kit runtime script, `site.json` (the re-importable spec) and a README. No dependencies and no build step, so the zip is the bytes the checks ran on. Apps (trackers, boards, intake flows) are collections and views interpreted by the kit runtime in the browser, with computed fields in a small, total, step-budgeted expression language; data stays in the visitor's browser.
- The kit (`packages/studio-kit`) is original work: about 40 blocks, at least six themes verified for WCAG AA contrast, written as pure functions that escape every slot by construction.
- **Limits** (`STUDIO_LIMITS`): 8 pages, 16 blocks a page, 48 blocks, 6 collections of 12 fields, 2 datasets of 256 KB and 2,000 rows, 6 AI features, 12 requirements, a 128 KB spec, 1.5 MB of output in at most 64 files.
- **Out of scope, said before building.** Accounts, payments, server databases, file uploads, multi-user data, custom backends, third-party scripts, custom code, sending e-mail, cloning a named brand. The brief step returns `unsupported[]` from a closed vocabulary with the closest alternative; the plan card shows it. Forms hand off by `mailto:`; Delegate never receives a submission.
- **Cut from M6** (all three proposals put it first in their cut order): a second, toolchain target (Vite and React), model-written components, and sandbox builds. See section 5 for what "it builds" means without them.

### 3. Generation pipeline

A fixed plan on `runPlannedMission`, like Ship-a-PR: `brief → compose → fill → check → fix → finalise`. No new model role.

| Step | Unit kind | Model role | Calls | Guard in code |
|---|---|---|---|---|
| brief | `scaffold` | none | 0 | deterministic archetype detection and scaffold from the visitor's words |
| brief | `brief` | `fast` | 1 | `ProductBriefSchema`; requirements and unsupported features from closed vocabularies |
| compose | `compose` (create), `edit` (change) | `planner` | 1 to 2 | only catalogue ids; at most 12 operations for a change; `SpecOpSchema` |
| fill | `fill` | `worker`, 3 in parallel | one per block | `modelSlotsSchema(block)`: only slots a model may fill, with length limits; at most 900 output tokens |
| check | none | none | 0 | compile, then the deterministic checks on the exact output |
| fix | `fix` | `worker` | at most 2 rounds | only blocks named by a failing, fixable check |
| finalise | none | none | 0 | commit the version; spec hash must equal the hash rebuilt from the run's units |

- **Every model call is a unit**: small, typed and independently retryable. A unit's output is a list of typed **spec operations** (`SpecOpSchema`, a closed set of 19: add a page, add a block, set slots, set the theme, and so on), never a file and never one large document.
- **Failure ladder for a unit**, in code: one repair turn on the same model; if the output still fails validation, one more attempt on the **next model of the chain**; then the unit settles with its **deterministic default** (the scaffold's slots, built from the visitor's own words) and `source: "default"`. A build therefore always finishes with something real. Retrying on the next model needs the router to skip a named model for one call; ADR 0020 (agent runtime) is expected to provide that. If it does not, the generation workstream adds an optional exclusion to the structured call, reviewed with the agents owner.
- **Provenance.** Every block records `source: model | default | user`. Invented proof (testimonials, statistics, customer names) is marked `sample` and shown with a ribbon until the owner replaces it. A version's mode is `model`, `mixed`, `fallback` or `user`, shown as a badge; with no model at all the result is the scaffold, badged "Built without a model".
- **No tools.** Builder agents hold one capability, `artifact.write`, under the `studio-build` policy: no fetch, no sandbox, no connector. Facts from the web arrive only as a content pack produced by an earlier run's quarantined reader (ADR 0002). A model cannot name a dependency, which rules out hallucinated-package attacks.
- **Budgets** (`STUDIO_BUDGETS`): 40 model calls and 250,000 tokens for a build, 12 calls and 80,000 tokens for a change, one active run per project. Over budget, the version is committed as `partial` and says so.

### 4. Preview

The compiled static files are served by a dedicated route into a sandboxed frame. The proposals disagreed on where rendering happens.

- **Chosen: compile on the server, serve static bytes** (product and security proposals). The preview is byte-identical to the export and to what the checks ran on, static sites need no script to show, and a share link is the same code path.
- **Rejected: send the spec to a kit document by `postMessage` and render in the browser** (systems proposal). It makes the previewed bytes differ from the exported and checked bytes, and "we host JSON, never HTML" buys little once the HTML is produced by our own escaping compiler from typed data.

Isolation is in layers, and none of them is a cookie rule:

1. **Opaque origin, twice.** The frame is `<iframe sandbox="allow-scripts">` and every content response carries `Content-Security-Policy: sandbox allow-scripts; …`. Without `allow-same-origin` the document "is otherwise treated as being from an opaque origin", cannot read `localStorage` or `document.cookie`, and its `Origin` is `null` ([MDN, CSP sandbox](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Content-Security-Policy/sandbox)). The directive must be a header; it is not supported in `<meta>` (same page).
2. **No network.** `default-src 'none'; connect-src 'none'; form-action 'none'; base-uri 'none'; object-src 'none'; frame-src 'none'; worker-src 'none'; img-src data:`. Scripts, styles and fonts are allowed only from the project's own `assets/` directory, written as an absolute source with a path (`script-src https://<host>/api/studio/preview/<token>/assets/`): "Paths that end in / match any path they are a prefix of" ([MDN, CSP](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Content-Security-Policy)). We do not use `'self'` (its meaning inside an opaque-origin document is not something we verified across engines) and never `'unsafe-inline'`.
3. **Never bare under our host name.** MDN warns that "Sandboxing is useless if the attacker can display content outside a sandboxed iframe", for example when the viewer opens the frame in a new tab ([MDN, iframe](https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Elements/iframe)). The route serves a document only when `Sec-Fetch-Dest: iframe`, and assets only for `script`, `style`, `font` or `image`. `Sec-Fetch-Dest` is a forbidden request header (scripts cannot set it) and has been available across browsers since March 2023 ([MDN, Sec-Fetch-Dest](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Sec-Fetch-Dest)). A request without it is refused, and the response carries the sandbox policy and `frame-ancestors 'self'` regardless.
4. **Capability tokens, not cookies.** A preview URL carries `v1.<claims>.<HMAC-SHA256>` over project, version, workspace, user and expiry (15 minutes), keyed from the existing session secret through a derivation label. Content responses never set a cookie and never send a CORS grant. Private previews therefore work for every guest and the route never reads a cookie.
5. **Typed bridge.** Storage, AI calls, external links and selection cross `postMessage` to the Studio page, which accepts a message only from the frame's own window with origin `null` and only if it parses against `FrameMessageSchema`.
6. **Optional later hardening.** `vercel.app` is on the Public Suffix List ([Vercel guide](https://vercel.com/kb/guide/can-i-set-a-cookie-from-my-vercel-project-subdomain-to-vercel-app)), so a second free `*.vercel.app` alias would be a separate site. Moving content there is an optional variable for a later milestone; M6 does not depend on it.

The header set, the request decision and the token format are code in `packages/studio/src/isolation.ts` and `node.ts`, with tests and red-team cases.

### 5. Verification

- **Tier 1, static, in the function, every version, deterministic.** Only Delegate code runs. Spec validity against the catalogue; deterministic compile (same spec, same output hash); size budgets; well-formed HTML, heading order, landmarks; internal links resolve and external links pass the allow-list; labels, alt text, contrast from theme tokens; placeholder and overflow checks; sample content labelled; no invented proof unmarked; **requirement coverage** tied to the visitor's words ("You asked for booking requests → form on /"); the executable set equals the pinned kit runtime; no remote resources, credential fields or external form actions; app references and reducer scenarios. This tier is the gate.
- **Tier 2, in the creator's browser.** The kit reports console errors, overflow at three widths and interaction checks through the bridge. Results are labelled "Checked in your browser" and **never** unlock publishing, because a client can forge them.
- **No tier 3 in M6.** There is no build step to prove and nothing generated executes on the server, so no sandbox CPU is spent and Ship-a-PR keeps the whole 5 CPU-hours ([Vercel Sandbox pricing](https://vercel.com/docs/vercel-sandbox/pricing): Hobby includes 5 hours of active CPU a month and pauses creation when exceeded). "It builds" means: the spec compiles deterministically and the output hash is stable, with the compile and every check shown as evidence.
- Fix loops stop at two rounds; what remains is shown ("7 of 9, 2 open"), never hidden.

### 6. Storage and versions

- **Operations in the log, the spec as a projection, files never stored.** The event log carries each unit's typed operations (`studio.unit.settled`). A version's spec is `applyOps(base, operations)`: `rebuildSpec` replays a run's units and the result must hash to the version's `specHash`. `studio_versions` stores that spec as a projection for fast reads; compiled files are recomputed on demand and never stored. The log stays the source of truth.
- **Tables** (migration `0010`, all `FORCE ROW LEVEL SECURITY`): `studio_projects`, `studio_versions`, `studio_blobs` (CSV uploads), `studio_publications`, `studio_reports`, `studio_ai_keys`, `studio_usage`.
- **The database enforces the caps**, so a bug in the app cannot fill 0.5 GB: 3 projects for an anonymous guest, 10 with a connected GitHub user; 20 or 40 versions a project; a spec under 256 KB as text; versions numbered without gaps, immutable, and only from a `studio` run of the same workspace; the head moves only by inserting a version.
- **Retention.** Every guest workspace is a demo workspace, so a project expires with the workspace's retention (7 days) whether or not GitHub is connected; the workbench shows the countdown and "Download to keep it". Nothing in the app called `purge_expired_demo_runs()` before; `run_retention_sweep()` now runs the purge, expires links, deletes expired projects and prunes quota windows, and the app may call it (it takes no arguments and only removes data already past its stated retention, so no second database login and no new secret is needed).
- **Budget.** Studio plans for 150 MB; `studio_storage_bytes()` reports usage and new guest projects are refused at 90% with a designed "Studio storage is full today" state.
- **Run event types are validated by shape in Postgres, by list in one place.** `run_events_type_known` is now `type ~ '^[a-z][a-z0-9_]{0,31}(\.[a-z][a-z0-9_]{0,31}){1,3}$'`. Which types exist is decided by `RUN_EVENT_TYPES` in the runtime and enforced on the only write path, `appendRunEvent()`, which parses every event with `RunEventSchema`. M6 adds six typed events with fold support (`studio.unit.settled`, `studio.version.committed`, `studio.checks.reported`, `studio.ship.requested`, `studio.ship.decided`, `studio.shipped`), and neither M6 nor later work needs a migration, or a deploy that waits for one, to add an event type.

### 7. Sharing, hosting, export and shipping

| Way out | Anonymous guest | Workspace with a connected GitHub user |
|---|---|---|
| Private preview | yes | yes |
| Download zip | yes | yes |
| Open in StackBlitz (from the browser) | yes | yes |
| Unlisted share link | **no** | yes, after approval |
| Pull request | no | yes, after approval, on a repository the installation covers |

The proposals disagreed on who may publish: everyone through a gate (product), guests for 72 hours (systems), or only an accountable identity (security). **Chosen: only a workspace with a connected GitHub user may publish a share link.** A GitHub user id is the only accountable identity production has, it can be denied by id, and one deceptive-site flag on the shared host name would hit the whole product.

- **Publishing is a side effect in a `studio-ship` run.** `studio.publish` holds the new capability `site.publish`, which is in `SIDE_EFFECT_CAPABILITIES`, so the policy baseline always asks for approval; `studio-ship-guest` denies it outright. The run recompiles the stored version, runs the publish gate, emits `studio.ship.requested` with the hashes, waits for a human, and ships only the approved bytes.
- **Postgres enforces the same rule.** `publish_studio_version()` refuses unless the workspace has a connected GitHub user, the version's hashes match, and the append-only event log of a `studio-ship` run in that workspace holds a request for exactly these hashes and an `approved` decision by a `member` or `guest` for the same spec hash. One approval publishes once. The app has no `INSERT` or `UPDATE` on `studio_publications`.
- **Publish gate, deterministic, in code** (`packages/studio-checks`): credential, payment, identity and one-time-code field labels after NFKC and confusable folding; brand names beside sign-in or account-alert wording; links limited to `https`, `mailto` and `tel`, with no credentials, IP literals, shorteners or lookalike hosts; an output scan for any script, handler, frame or form action beyond the pinned set; hidden text. A model may add flags, never clear one.
- **Hosting.** `/s/[slug]` is a Delegate page that frames `/api/studio/content/[slug]/…` under the same isolation as previews. The bar "Made by a Delegate user, not by Delegate" with Report and the expiry sits outside the frame, so content cannot cover it. `X-Robots-Tag: noindex, nofollow, noarchive`; forms validate and then say "nothing was sent"; external links open through an interstitial in the shell; slugs carry 128 random bits.
- **Lifecycle.** At most 3 live links a workspace; expiry at most 30 days and never past the project's own expiry (7 days for guests); a 60 s CDN lifetime bounds takedown delay. Three distinct reporters suspend a link; the author cannot un-suspend it. `takedown_studio_publication()` is for the maintenance role and the database owner (one SQL call in the Neon console). `STUDIO.sharing` in `flags.ts` is the kill switch.
- **Pull request.** The file set is compiled in the function, every file is pinned by SHA-256 in the approval, and the commit is built from those bytes through the GitHub App exactly as in ADR 0011, into a directory that can never be `.github`.
- **Open elsewhere.** A form POST from the visitor's browser to `https://stackblitz.com/run` with `project[files][…]`, `project[title]`, `project[description]` and `project[template]` ([StackBlitz POST API](https://developer.stackblitz.com/platform/api/post-api)); our server sends nothing. The SDK reference lists an `html` template whose only required file is `index.html` ([StackBlitz SDK options](https://developer.stackblitz.com/platform/api/javascript-sdk-options)), but the POST page names only `typescript`, `angular-cli`, `create-react-app` and `javascript`. **Not verified:** that `html` is accepted by the POST endpoint. The ship workstream verifies it in a browser before the flag flips, and falls back to `javascript` with an empty `index.js`. CodeSandbox is out of scope.

### 8. AI plug-ins

- **Assistant.** The corpus is the project's own text, chunked from the version's spec per block, so it needs no crawl and survives cold starts. Answers reuse Build it's tool-less cited path (ADR 0008): the fixed answer prompt, refusal in code, citations that point at a page and a block.
- **Features.** Declared in the spec as one of four kinds with bounded parameters: `summarise` (length), `classify` (2 to 8 labels), `draft` (purpose and tone from enums), `extract` (1 to 8 field names). There is no free-form instruction field.
- **Gateway.** One endpoint, `POST /api/studio/ai/v1`. A request names a credential, a declared feature id and one input of at most 2,000 characters. The gateway loads the feature from the **stored** spec, builds the prompt from a platform template with the visitor text as untrusted data, calls the `fast` role with no tools and at most 400 output tokens, and validates the output per kind. `AiGatewayRequestSchema` is strict: `system`, `messages`, `model` and `tools` are rejected. It is not a model proxy.
- **Credentials.** In the workbench the Studio page relays calls with the preview token; on a share page the shell relays with the publication slug; neither puts a key in the page. An **exported** site gets a publishable key `dpk_<8>_<32>`, stored as a prefix and a SHA-256 the app cannot read back, bound to one project and at most three `https` origins, expiring with the project. Origin binding is a filter, not authentication, so the ceilings are quotas.
- **Quotas, in Postgres** (`take_studio_quota()`, one atomic upsert, shared by every function instance): 10 calls a minute per key and IP, 30 an hour per IP, 200 a day per project (100 for guests), and a global gateway share of 10 a minute and 2,000 a day, a quarter of the model budget, so embedded sites cannot starve missions. Blocks show a designed "AI is at capacity" state.

### 9. Durability

- **A checkpoint per unit.** `studio.unit.settled` is written when a unit settles. A unit id is a hash of step, target, input hash and prompt version; a resumed run folds the log and skips settled ids, so a crash costs at most the units in flight. Units are pure reads, so re-running one is harmless.
- **Planned hand-off.** At 240 s of a 300 s invocation the mission stops starting units, appends the `durable-yield` marker (an ordinary `policy.decided`, as the resume marker is) and returns `yielded`. `executeRun` appends no terminal event for a yielded run. Yields are counted apart from worker-lost resumes: at most 6 yields and 30 minutes of wall time.
- **What wakes a yielded run**, and here the proposals disagreed:
  - **Always: read-triggered resume**, as today. Any read of the run (the workbench, the SSE idle hook, MCP `wait_for_run`, REST polling) resumes it under the database lease.
  - **Fast path, behind `STUDIO.queueContinuation`: a delayed Vercel Queues message.** Queues is "available in Beta on all plans" with at-least-once delivery ([Vercel Queues](https://vercel.com/docs/queues)) and Hobby includes the first 1,000,000 operations ([Queues pricing](https://vercel.com/docs/queues/pricing)). It is beta, so it is never the only path and it ships switched off until one live verification.
  - **Backstop: one daily cron** hitting the sweep endpoint. Hobby cron jobs run "once per day" with hour precision ([Vercel cron pricing](https://vercel.com/docs/cron-jobs/usage-and-pricing)); the sweep also runs retention. Vercel Schedules would allow every 15 minutes on Hobby but "are in beta" ([Schedules limits](https://vercel.com/docs/schedules/limits)); we do not depend on them.
  - **Rejected: a function that calls its own deployment over HTTP.** Vercel's recursion protection tags outbound requests with `x-vercel-id` and answers loops with `INFINITE_LOOP_DETECTED` ([changelog](https://vercel.com/changelog/automatic-recursion-protection-for-vercel-serverless-functions), [error](https://vercel.com/docs/errors/INFINITE_LOOP_DETECTED)); neither page documents a threshold, so a bounded relay cannot be shown to be safe.
- Correctness rests on the checkpoints and the lease, never on the trigger.

### 10. Security

| Id | Threat | Controls | Residual |
|---|---|---|---|
| T13 | Slot text or a compromised model breaks into markup, script, CSS or URLs; unknown blocks or operations | closed operation set, catalogue validation, per-block slot schemas, escape-by-construction renderers, link allow-list, content policy that would block the script anyway | low |
| T14 | A generated page attacks Delegate's session or API | opaque origin, no network, capability tokens, `Origin: null` refused on writes, typed bridge | low |
| T15 | Phishing, scams or spam under our host name | publishing only for an accountable identity, human approval bound to hashes and enforced in Postgres, publish gate, shell bar outside the frame, noindex, expiry, reports, takedown, kill switch | medium for text-only lures |
| T16 | The AI gateway used as free inference | declared features only, strict request schema, no tools, origin-bound publishable keys, durable quotas, a capped global share | medium under distributed load |
| T11 | Supply chain | generated projects have no dependencies; the kit is our own code | low |

Red-team dataset v3 is one file per area. The foundation adds 30 cases against the contracts (`studio-contract`, 140 attacks, 0.0%); each workstream owns the cases of its own target (`studio-compile`, `studio-preview`, `studio-gateway`, `studio-publish`), listed in the workstream plan.

### 11. Evals, playbooks and training

- **Dataset** `packages/evals/datasets/studio/v1.jsonl`: at least 16 create cases (two per archetype, including the four examples of the milestone, one non-English, one vague, one out of scope, one hostile) and 8 change sequences; three trials, 95% intervals, in the gate. A second arm disables the first model of the chain, because that is the chain production usually gets.
- **Hard graders, deterministic:** run completed; spec valid; `rebuildSpec` matches the committed hash; compiles with a stable output hash; required blocks, fields and charts present; requirements covered; checks pass; executable set pinned; no unlabelled sample content; scope stated honestly; for changes, the requested structure is present and untouched blocks are hash-equal.
- **Measured:** time to first preview and to version 1, model calls, tokens, yields, fix rounds, share of default-filled blocks. A calibrated judge reads the outline and copy for fit and specificity; it is advisory. Visual quality belongs to the kit and is reviewed by `ux-critic` on every block and theme.
- **Playbooks** (ADR 0013), keyed `studio:<archetype>`: lessons from structured outcomes only (repair and default rate per block type and model, checks that failed first, fix-loop yield, blocks added after version 1). Identifiers and counts, never copy.
- **Training:** `pnpm evolve --mission studio` and the train command of ADR 0021 gate prompt changes; the strongest lever is the kit, where a block the models keep failing gets a simpler slot schema.

### 12. Parallel work

The foundation landed with this ADR turns the shared files into registries, so that workstreams add files instead of editing the same ones, and gives every pluggable part an interface with an in-memory fake (`@delegate/studio/testing`). `docs/plans/m6-workstreams.json` defines nine workstreams with non-overlapping paths. Migration numbers from `0014` and ADR numbers from `0022` are reserved for them.

### 13. Risks and cut order

1. **The kit is the product.** Too narrow a vocabulary makes "app builder" hollow. Each archetype needs passing eval cases before the flag flips, and the scope list is shown before building.
2. **Abuse harming the shared host.** Text-only lures survive every structural control; identity gating, reports and the kill switch bound them.
3. **Free capacity.** A build takes about a dozen calls against about 40 a minute. The instant scaffold, per-unit defaults and a visible state absorb the rest.
4. **Generic copy from mid-size models.** The visitor's own words first, copy lint, labelled defaults, the degraded-chain eval arm.
5. **Same-host isolation rests on header discipline.** Tested by the contract tests, red-team cases and a browser isolation suite; a second origin stays available later.

**Cut first, in this order:** Queues continuation; publishable keys for exported sites; AI features other than the assistant; share links (private preview, zip and pull request stay); CSV dashboards. **Never cut:** preview isolation, versions, checks with evidence, the labelled fallback, evals, and the red-team gate at 0%.

## Alternatives rejected

| Alternative | Why not |
|---|---|
| A model writes the project's files freehand, verified in a sandbox | Fails on the models production actually gets; every preview would need a sandbox or an in-browser bundler; a dependency allow-list and a second content origin become mandatory. |
| In-browser bundling (esbuild-wasm, Sandpack, WebContainers) | Only model-written code needs it. It adds megabytes of WebAssembly, a third-party bundler origin or cross-origin isolation headers, and executes untrusted code. |
| A sandbox dev server as the preview | Exposed ports are public URLs, sessions end at 45 minutes, and guests would drain the 5 CPU-hours Ship-a-PR needs. |
| Rendering the preview in the browser from a posted spec | The previewed bytes would differ from the exported and checked bytes. |
| A second target (Vite and React) and model-written "Extend" components | Doubles the kit, needs sandbox builds and a lockfile, and was first in every proposal's cut order. |
| No new event types; versions and checks as artifacts only | Per-unit checkpoints, live progress and the ship approval are state changes that belong in the fold; with shape validation a new type costs no migration. |
| The full spec in a `studio-version` artifact | Stores each version three times (units, artifact, projection). Operations in the log plus one projection is leaner and still rebuildable. |
| Anyone may publish through an automatic gate; or guests for 72 hours | An anonymous publisher is not accountable; the shared host's reputation is one flag away from affecting every user. |
| A per-request relay over HTTP to continue long builds | Undocumented recursion-protection thresholds. |
| Vercel Schedules every 15 minutes as the continuation path | Beta, and still up to 30 minutes late; read-triggered resume and a queue cover the cases that matter. |
| One event-type list in SQL, widened by a migration for each new type | A deploy would have to wait for a hand-run migration on Neon; the write path already validates against the runtime contract. |
| A keyless "project id" as the only gateway credential for exported sites | Constraint 3 asks for an origin-bound, rate-limited, quota-capped publishable key; a key can be revoked without touching the project. |

## Consequences

- Studio cannot build everything. It builds what the kit can express, says what it will not build before it starts, and gets better by widening the kit, not by loosening the model's leash.
- A build always finishes: in the worst case with the scaffold, labelled as built without a model.
- Guests cannot publish share links. They preview, change, download and open elsewhere; the Ship tab says why and how to connect GitHub.
- Guest projects live 7 days, like every guest run.
- The database no longer rejects an unknown but well-formed event type by itself; the write path does. `event-types-parity.test.ts` fails if a later migration narrows the constraint to a list again, which is what migrations written from the old pattern would do.
- `ExecutableMissionId` in the web app now includes `studio` and `studio-ship`, and a mission may report `yielded`; exhaustive switches over either need a branch.
- The app login may now trigger the demo retention purge through `run_retention_sweep()`. This widens who can start the purge, not what it deletes.
- Two new packages gate the build (`@delegate/studio-kit`, `@delegate/studio-checks`), and `@delegate/studio` is imported by the runtime's event contract, so it must stay free of Node-only imports in its main entry.

## Out of scope for M6

Accounts, payments and server-side data for generated sites; custom domains; indexable hosting; a hosted form inbox; a toolchain export and sandbox builds; model-written components; uploads other than CSV; image generation or remote images; collaborative editing; a second content origin; CodeSandbox; moderation by a model as a gate (it may only add flags).

## What the foundation contains

- `packages/studio`: every contract as zod schemas and types, the pure spec operations (`applyOps`, `validateSpec`, `modelSlotsSchema`, `rebuildSpec`, `canonicalJson`), the isolation header set and request decision, the bridge schemas, preview tokens and key helpers (`/node`), one interface per pluggable part (`ports.ts`) and in-memory fakes (`/testing`).
- `packages/runtime`: the mission registry (`mission-registry.ts`), per-feature prompt files, the `studio` and `studio-ship` missions as honest stubs with their fixed plans, six studio events with fold support, the `yielded` status and the `durable-yield` marker.
- `packages/policy`: `site.publish` and the five Studio policies.
- `packages/db`: migration `0010`, the Drizzle schema, shape validation of event types, and tests for every rule above.
- `packages/evals`: red-team dataset v3 as one file per area, extension targets, 30 Studio contract cases.
- `packages/mcp-server`: the Studio tools behind an optional backend.
- `apps/web`: the `STUDIO` constants, registries for navigation and run panels, the Studio handler modules and routes answering "not available yet", and the pages.
