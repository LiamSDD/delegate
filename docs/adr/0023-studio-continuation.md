# ADR 0023: Studio continuation: yield, queue and the daily sweep

- Status: Accepted (the queue path is built and stays behind `STUDIO.queueContinuation`, which is off)
- Date: 2026-11-26
- Builds on: ADR 0007 (durable runs from the event log), ADR 0017 (Studio; slices, `sliceDecision`, `ContinuationDriver`)
- Workstream: M6 `durability`

## Context

A Studio build can need more than one Vercel Hobby invocation (300 s). The mission settles units until its slice runs out (`sliceExpired`, 240 s), appends a yield marker (`policy.decided`, policy `durable-yield`) and returns `yielded`. Something then has to start the next slice. Before this record the only thing that did was a page read, and only after the 30 s quiet period that ADR 0007 uses to detect a lost worker. That read also wrote a worker-lost resume marker, counted the hand-off against `MAX_RESUMES` (2) and refused runs older than `MAX_RESUME_AGE_MS` (30 minutes), so a long build was closed as "worker lost" after its third slice or after half an hour without a reader.

Constraints: $0 and no new account (ADR 0003); no required environment variable; a function that calls its own deployment over HTTP is out of scope; the mission must not choose who wakes it (review finding D9).

## Decision

### 1. A planned yield is not a lost worker

`resumeDecision` gains a `continue` outcome for a run whose log ends with a yield marker (`endedWithYield`). It skips the quiet period, is not counted against `MAX_RESUMES`, ignores `MAX_RESUME_AGE_MS` and is never handed to the stale sweeper; it still waits for a live lease, a worker in this instance and a finished run. `resumeRun` checks the log again under the lease, appends no resume marker and passes the log unchanged to the mission. Runs that did not yield keep every existing rule.

Durability only decides when a run wakes. What the slice does is the mission's decision: `sliceDecision({ yields, idleMs })` returns `final` after `STUDIO_BUDGETS.maxYields` (6) yields or after 30 minutes idle, and a final slice settles every open unit with its code-written default and commits. No file in this workstream reads those constants (a test enforces it).

### 2. One caller enqueues: `execute-run.ts`

After a mission returns `yielded`, and after its lease is released, `executeRun` calls `ContinuationDriver.enqueue({ runId, reason: "yield", attempt })` once. `attempt` is the number of yield markers in the log, so one yield is one message. A run that completed, failed, never got the lease or lost it enqueues nothing. A failed enqueue is logged and changes nothing: the next read or the sweep continues the run.

### 3. Three drivers behind one port (`apps/web/src/server/studio/continuation.ts`)

| `STUDIO.queueContinuation` | Where | Driver |
|---|---|---|
| off (today) | anywhere | read-triggered: `enqueue` accepts nothing; a page read continues at once, the daily sweep finishes the rest |
| on | Vercel deployment (`VERCEL=1`, production build) | Vercel Queues: one message to topic `studio-continuation`, `delaySeconds: 3`, `idempotencyKey: studio-continue:<runId>:<attempt>`, `retentionSeconds: 3600` |
| on | elsewhere (`next dev`, self-hosted `next start`, tests) | in-process timer behind the same interface, 3 s delay, deduplicated by the same key, three retries while the run is still held |

`@vercel/queue` is imported with `import()` inside the queue driver and the queue consumer only. With the flag off no queue code runs and the module is never loaded.

### 4. The consumer: `POST /api/internal/studio/continue`

The message is `{ runId, reason, attempt }` and nothing else (`z.strictObject`): a body that names a workspace, a user or any other field is refused. The route takes `continue.run.minute` (4 per run per minute, `take_studio_quota`), asks `studio_continuation_target(runId)` for the owner (it answers only for a non-terminal `studio` run whose last event is a yield marker), reads the run as that owner and calls the same `reviveOrSweep` path under the lease. An unknown, finished, non-Studio or non-yielded run is answered `not_continuable` and nothing changes. Duplicates are no-ops: the lease, an in-process set held until the scheduled slice ends, and the settled units in the log.

On Vercel the route is wrapped in `handleCallback` and declared a queue consumer in `apps/web/vercel.json` (`experimentalTriggers`, `queue/v2beta`, `maxDeliveries: 5`, `retryAfterSeconds: 15`). Outside Vercel it accepts one JSON message of at most 1 KiB in development and tests, and answers 404 in a non-Vercel production build, where the timer calls the same function directly.

### 5. The sweep: `GET /api/internal/studio/sweep`, daily

`apps/web/vercel.json` declares one cron, `17 4 * * *` (Hobby allows one run a day and may start it anywhere inside the hour). The route needs no secret: `run_retention_sweep()` takes no argument and only removes data already past its retention. It is limited to one run per ten minutes (`sweep.global.window`), answers counts only, and requires `Authorization: Bearer $CRON_SECRET` if, and only if, `CRON_SECRET` is set. It always runs retention, because retention must keep running if Studio is switched off again; it wakes `list_stalled_studio_runs(20)` only while Studio is enabled, each as the owner the function reads from the run row. A yielded build woken a day late runs its final slice, so a build nobody reads is finished within a day.

## Facts relied on (read 2026-11-26)

- Vercel Queues docs (`/docs/queues`, `/docs/queues/sdk`, `/docs/queues/concepts`, `/docs/queues/pricing`, updated 2026-08 to 2026-09): beta on all plans; Hobby includes the first 1,000,000 operations; a send with an idempotency key counts twice. `send(topic, payload, { delaySeconds, idempotencyKey, retentionSeconds })`; retention 60 s to 7 days (default 24 h); delay up to 7 days, capped at retention; the SDK types state the deduplication window as `min(retention, 24 hours)`; idempotency keys of at most 256 characters. Delivery is at least once; push messages go back to the deployment that published them. Credentials come from the Vercel environment (OIDC, `@vercel/oidc`), no secret.
- A function with a `queue/v2beta` trigger "has no public URL and can only be invoked by Vercel's internal queue infrastructure". `@vercel/queue` 0.11.0 (published 2026-11-02) does not verify the sender of a callback itself: in binary mode it trusts the pushed payload. The protection is the platform's private consumer, so the route keeps its own checks (strict message, owner from the database, per-run quota) and a forged message could at worst wake a yielded build a few seconds early.
- Cron Jobs docs (`/docs/cron-jobs`, `/docs/cron-jobs/manage-cron-jobs`, updated 2026-08 and 2026-09): a GET to the production deployment with user agent `vercel-cron/1.0` and header `x-vercel-cron-schedule`; if `CRON_SECRET` is set it is sent as `Authorization: Bearer <value>`; Hobby: once a day, more often fails the deployment, invoked anywhere inside the hour; no retries, best-effort delivery, occasional duplicates; crons do not follow redirects; cron jobs are labelled legacy and will move to Schedules (out of scope here).

## Consequences

- A build that yields continues on the next read with no wait, and finishes on its own within a day if nobody reads it. With the queue on, it continues within seconds without a tab.
- Measured with the fakes: 30 units of 120 ms with a 1 s slice yielded 3 times and finished in 3.8 s through the in-process driver; none of the slices was final.
- Not verified on a real deployment (no credentials in a worktree). Before `STUDIO.queueContinuation` is turned on, the lead deploys a preview and confirms that the build accepts the `experimentalTriggers` entry and the cron, that the continue route is unreachable from the internet, that a yielded build continues within seconds, and how many queue operations a build uses.
- `@vercel/queue` is a new dependency, pinned in the catalog; it is beta and its option names may change, so the driver is a thin adapter with tests against a mocked module.
