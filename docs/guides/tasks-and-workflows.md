# Tasks and workflows

Saved agents (ADR 0030) can be given real work in two ways.

## Tasks

A task is work you hand to one agent: instructions, inputs (key and value pairs or free text), a description of the output you expect and, optionally, an output schema.

- **One-off or recurring.** A one-off task runs when you press Run. A recurring task uses the schedules below.
- **Each run is a custom-agent run.** The task becomes the message of a normal `custom-agent` run, so the run page, the event log, approvals and the model chain all apply. The task keeps a results history: status (pending, running, done, failed), the output, a link to the run, the model that answered, the duration and the error.
- **Output schema.** With fields declared, the agent is asked for one JSON object. The reply is parsed and validated with zod. A reply that does not match is retried once with the validation problem; if the second reply still does not match, the run is marked failed and the raw text is kept.

## Workflows

A workflow belongs to an agent and is drawn on a canvas: one trigger, then steps joined by connections. Each step's output is available to later steps by templating, for example `{{trigger.body.email}}` or `{{steps.lookup.output.body.id}}`. In a JSON body, a value that is only a reference keeps its type, and every other value is escaped as a JSON string.

### Triggers

| Trigger | Starts a run when |
| --- | --- |
| Manual | You press Run (or call `POST /api/workflows/{id}/runs`). |
| Schedule | A daily time in a time zone, hourly at a minute, or every N minutes (5 or more). |
| Webhook | Something POSTs to the workflow's signed address. The address carries a secret token, stored only as a hash and shown once; creating a new one turns the old one off. You can also require the sender's signature (Standard Webhooks, GitHub `X-Hub-Signature-256` or Stripe `Stripe-Signature`): the shared secret is sealed like other workflow secrets, and a missing, wrong or older-than-5-minutes signature is refused with 401 before any run starts. |
| Form submission | Someone submits the hosted form at its public link (same token rules as the webhook). |
| Incoming message | The agent receives a message from chat, the API or MCP, or its own webhook. |
| Delegate event | An agent run finishes, or a task finishes, optionally filtered by agent, task and outcome. Runs started by a workflow never fire events, so workflows cannot loop. |
| Database change | A row changes in a table of a project in the same workspace. Project tables call `emitDataChange(projectId, table, op, row)`; the trigger is offered once project data is available on the server. |

### Steps

Call an agent (any agent in the workspace), run a task, HTTP request, send a notification, condition, loop, set data and wait.

- **HTTP requests** go through the SSRF guard: https only, the default port, no IP literals, no private, loopback, link-local or metadata addresses (checked again at connect time), 15 s timeout, 64 KB request and 256 KB response caps. Secret headers are sealed with the server's encryption key and never shown again.
- **Notifications** post to a Slack incoming webhook, a Discord webhook or any webhook. The webhook URL is a secret and is sealed the same way, so saving one needs `DELEGATE_ENCRYPTION_KEY`.
- **Email** is offered only when an email provider is configured: set `RESEND_API_KEY` and `DELEGATE_EMAIL_FROM`. Without both, the email option is hidden from the notification step, because sending email needs an account with a provider and Delegate stays free and keyless by default.
- **Conditions** use a small expression language evaluated without `eval`: comparisons (`==`, `!=`, `>`, `>=`, `<`, `<=`), `contains`, `startsWith`, `endsWith`, `&&`, `||`, `!`, parentheses and the functions `len`, `exists`, `lower`, `upper`, `trim`, `number` and `string`.
- **Loops** run one inner step per item, up to 25 items.
- **Project data** steps are registered by the project data module (`registerProjectDataPort`); until it is present they are not offered.

### Execution

- Every run is an append-only event log (`agent_workflow_events`); the run's status is a projection of it.
- The engine replays the log, picks the next step and appends its events: started, dispatched, succeeded or failed. A step that did not finish before its worker died is picked up again from the log.
- Each step can retry up to 3 times, waiting 2 s, 4 s and 8 s. After the last failure the run follows the step's red "on error" connection if there is one, and stops otherwise.
- A worker gives up a run after 240 s (the Vercel Hobby limit is 300 s), records `run.yielded` and queues a continuation; waits longer than 20 s park the run the same way.
- Caps: 60 step attempts per run, 10 runs started per workflow per minute, 10 unfinished runs per workflow, and one worker at a time per workflow.

## Scheduling and its precision

The Hobby plan runs crons at most once a day, so schedules do not depend on cron:

1. When a schedule is saved, the next tick is sent to the queue as a delayed Vercel Queues message (`delaySeconds`, up to one week).
2. When the tick arrives, it is claimed with a compare-and-set on `next_run_at`, the run starts and the following tick is queued, so the chain reschedules itself.
3. If the queue is unavailable, due schedules are picked up by an opportunistic check on app traffic (at most every 10 minutes) and by the daily sweep at 04:17 UTC.

On the hosted app a schedule usually fires within about a minute. If the queue path fails, it can be late by hours. A missed tick is not replayed; the next one runs. Outside Vercel the same messages are delivered by an in-process timer.

A saved agent's daily schedule (its Schedule trigger) uses the same queue: saving the agent queues a tick for the next local time, each run queues the following day's tick, and the traffic check and daily sweep stay as the backstop.

## Stopping and re-running a workflow run

Open a run in the run log to cancel it (queued, running or waiting) or to run it again with the same trigger input. Cancelling records `run.cancelled`, stops the agent or task run a step had started and frees the slot for the next queued run. Turning a workflow off or archiving it cancels its unfinished runs. A step with several incoming connections runs once every branch into it has finished; branches a condition did not take are skipped.
