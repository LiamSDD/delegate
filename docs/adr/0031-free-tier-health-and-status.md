# ADR 0031: Free-tier health, demotion and the status page

- Status: Accepted
- Date: 2026-11-28
- Builds on: ADR 0003 ($0 and keyless by default), ADR 0007 (durable runs from the event log), ADR 0020 (learned routing), ADR 0027 (bring your own model keys)

## Context

The free chain (NVIDIA's free endpoints at about 35 requests a minute per model, keyless Pollinations at 1.5 requests a minute, optional Groq, Cerebras, OpenRouter and Cloudflare keys set by the owner) is run by other people and changes without notice. Today a stale model id or a provider outage is found only when a visitor's run hits it: the router falls back after the failure, three failures put a provider in a one-minute cooldown, and nothing is remembered across runs or instances. There is no measured success rate per role and no page that says what is up. Spec: `docs/superpowers/specs/2026-11-28-m7-any-model-any-build-design.md`, decision D5 and section 3.

## Decision

**What is probed.** Every unique `provider/model` pair across the `planner`, `worker` and `fast` chains in `config/models.json` whose provider terms are `public-demo-ok`, whose provider is keyless or has its `apiKeyEnv` set by the owner, and whose kind is not `webllm`, `ollama` or `anthropic`. Each pair gets one text probe (system "Reply with one word.", user "Say ready.") and, when the entry supports tools, one tool probe (one `record_number` tool with `{ n: integer }`, user "Call record_number with n = 7.", `auto` tool choice). Both ask for 512 output tokens, or the entry's own `maxOutputTokens` when that is smaller, so a model that reasons before it answers (gpt-oss, Mistral Large 4, Qwen) has room to finish. The probe passes the entry's quirks and reasoning effort, so it uses the same request shape a real call does. A 200 that ends normally with no text, or with reasoning only, is a failure (`empty`), not a success. An answer that stopped at the token limit before its text or tool call is `cut_off`: a failed probe, but not a sign the model is broken.

**What is never probed.** Entries marked `interactive: false` are left out: they serve only runs that can wait minutes for an answer, their first token can take longer than a whole probe pass, and the status page leaves them out of each role's numbers so a slow model kept for those runs does not read as an outage. The bake-off still measures them with its offline timeouts. Probes never use a visitor's saved credential or a BYOK provider. They use only the owner's env keys for free tiers and the keyless providers. In-browser WebLLM and local Ollama are not probed because the server cannot reach them.

**Limits.** One probe pass covers at most 24 pairs, at most 2 calls in flight. A keyless pair is probed at most once an hour, which keeps Pollinations' 1.5 requests a minute for visitors. A single-flight slot (`claim_model_probe_slot`, 10-minute window) lets only one instance probe at a time.

**Retention.** Results go into a global table `model_health` (no `workspace_id`, so it is outside `delete_workspace_data()`). Rows older than 24 hours are deleted by the same function that inserts new ones. Every stored `detail` passes through `redactSecrets()` and is cut to 200 characters, because some providers echo the key in an error body. Health rows are operational telemetry, not run state: no run decision is rebuilt from them, and a demotion shows up in the run's own `model.fallback` events like any other fallback.

**Demotion, not removal.** The router takes an optional health snapshot. An entry whose latest probe is newer than 15 minutes and failed with `unavailable`, `client_error`, `empty` or `invalid_tool_call` moves to the end of its chain, after the learned order is applied. A `rate_limited`, `timeout` or `cut_off` result never demotes, because the first two pass on their own and the third says the probe budget was short, not that the model is down. A demoted entry is never dropped: when every kept entry fails, the demoted ones still serve the call, and when every entry is down the chain keeps its configured order.

**Schedule.** A Vercel cron calls `GET /api/internal/models/health` with the `CRON_SECRET` bearer at `41 5 * * *`. Vercel's cron usage page (checked 2026-11-28, https://vercel.com/docs/cron-jobs/usage-and-pricing) says: "Hobby accounts are limited to cron jobs that run once per day." It also lists Hobby's scheduling precision as per hour (±59 minutes), so the daily check lands some time between 05:41 and 06:40 UTC. The spec's "every 10 minutes" is therefore not promised on Hobby. Freshness between cron runs comes from an opportunistic trigger: after a run settles, the web app schedules one probe pass with `after()`, gated by the single-flight slot, so busy hours keep results fresh and idle hours cost nothing. A pass stops at its deadline (240 seconds from the cron, at most 90 seconds and never past the invocation's hand-off point after a run) and drops the probes it cut short instead of recording them as failures.

**Status page copy.** `/status` shows measured success rates per role with their sample sizes and the age of the last check. Results older than 2 hours are labelled with their age and greyed; the page never shows stale green. When every free entry failed its last check, it says "No free model answered the last check". It never says "always up", "immaculate" or "guaranteed", and it never renders a key-shaped string.

## Alternatives rejected

- **An external uptime service.** It costs money or needs an account, which ADR 0003 forbids for the default experience, and it would hold the owner's provider keys outside Delegate.
- **Probing inside every run.** It would spend the shared NVIDIA and Pollinations rate limits on probes instead of visitors' work, and add latency to every run's first call.

## Consequences

- The router can skip a known-dead model before a visitor waits on it, and the owner learns about stale ids from the status page instead of from failed runs.
- Probes spend a small, bounded share of the free limits: at most 48 calls per pass, at most one pass per 10 minutes across all instances, keyless pairs at most once an hour.
- On Hobby, idle periods leave the data stale; the status page says how old it is instead of hiding it.
