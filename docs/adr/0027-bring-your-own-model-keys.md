# ADR 0027: Bring your own model keys

- Status: Accepted
- Date: 2026-11-28
- Builds on: ADR 0003 ($0 and keyless by default), ADR 0007 (durable runs from the event log), ADR 0017 (Studio), amends ADR 0017's "no secret held for anyone" for model keys only

## Context

Delegate runs on free, keyless models by default. Visitors and enterprises asked to plug in the model they already pay for: an Anthropic key for Claude Fable 5.2 or Opus 5.5, an OpenAI key for GPT-6.2 Astra, or any of the providers listed below, with the fields each provider really requires. Runs continue on the server after the tab closes (durable resume, the daily sweep), so a key that lives only in the browser cannot finish a run. Spec: `docs/superpowers/specs/2026-11-28-m7-any-model-any-build-design.md`, §1 row "Any model", decisions D1 to D4; provider facts with sources in `docs/superpowers/specs/2026-11-28-provider-key-research.md`.

## Decision

**D1. Keys are stored, encrypted, per workspace.**
- A key the visitor chooses to save is sealed with the existing `SecretBox` (AES-256-GCM, `DELEGATE_ENCRYPTION_KEY`, row id as additional data) in a new table `model_credentials`, FORCE row-level security, admin-only writes, included in `delete_workspace_data()`.
- Guests may save keys too; a guest credential expires with the guest workspace (7 days) and the UI says so.
- A key is never sent to a model, never written to the event log, a trace, an artifact, an error message or a log line. Error bodies pass through `redactSecrets()` before they are stored, because some providers echo the key.
- The rule that Delegate never holds deploy secrets or end users' data (T19) is unchanged.

**D2. The user's money is capped by the user; Delegate's money stays at zero.**
- A new run audience `byok` sits beside `public-demo` and `owner`. A run is `byok` when at least one role resolves to a user credential.
- `zero-spend` applies to providers Delegate pays for. Spend on a user credential is bounded by caps the user sets: per run (default 2 USD) and per calendar month (default 20 USD), enforced by `Budget` with catalogue prices; the month total is a durable ledger (`model_spend`).
- A model without a catalogue price (custom endpoint, unknown id) needs input and output prices from the user, or runs under a token cap only (default 300,000 tokens a run) and the UI says "cost unknown".

**D3. Providers and fields.** One catalogue file, `config/providers.json`, lists every provider with its adapter kind, base URL, auth style, required and optional fields, key-format hints (warnings only, never a refusal), validation call, free-tier facts and default models. Model ids stay in config files only.

| Provider | Adapter kind | Fields |
|---|---|---|
| Anthropic | `anthropic` (Bearer, `anthropic-version: 2026-10-21`, no sampling parameters) | key; workspace id (required for unscoped keys) |
| OpenAI | `openai-responses` (tools on GPT-6.2 need the Responses API) | key; optional organization, project |
| Google Gemini (AI Studio) | `openai-compatible` at `/v1beta/openai/` | key |
| Google Vertex AI | `openai-compatible` with `vertex-oauth` auth | project, location, service-account JSON or access token |
| Azure OpenAI / Foundry | `openai-compatible` v1 path, `api-key` header | endpoint, deployment, key |
| AWS Bedrock | `openai-compatible` on `bedrock-runtime` with Bearer API key, or `bedrock-sigv4` | region; API key, or access key id, secret, optional session token |
| Mistral, Groq, Together, Fireworks, DeepSeek, xAI, OpenRouter, Cohere (compat), Perplexity, Cerebras, NVIDIA, Hugging Face router | `openai-compatible` | key (plus Hugging Face optional bill-to) |
| Ollama, LM Studio, any OpenAI-compatible server | `openai-compatible`, custom base URL | base URL, optional key; owner and self-hosted only, SSRF-guarded |

Three adapter kinds cover every row: the Anthropic adapter, a new OpenAI Responses adapter, and the OpenAI-compatible adapter with pluggable auth styles `bearer`, `x-api-key`, `api-key`, `vertex-oauth` (RS256 service-account JWT exchanged for an access token) and `bedrock-sigv4` (HMAC-SHA256 request signing), all on node `crypto` with no new dependency.

**D4. Routing with user keys.** The user assigns a model to each role (`planner`, `worker`, `fast`) from the models their credentials can see (fetched live from the provider's models endpoint, merged with catalogue defaults). The resolved chain is the user's models for that role first. Learned routing never reorders user entries. Owner decision (2026-11-28) amending the spec: once a key and a model are set, they are used on every surface (missions, chat, reflection, Studio) with no silent switch to free models; "Fall back to free models" is off by default and can be turned on, and one site-wide toggle, "Use free models", sets the whole workspace back to the free chain without deleting any key. Any model id is accepted, including ones released after this ADR: the model list is fetched live from the provider, unknown ids run with a default context window, tools on, "cost unknown" and the token cap.

Where the visitor's model is used: every mission run (including Studio and code builds, which run as missions), durable resumes, the post-run reflection, and assistant chat in the visitor's own workspace. Two surfaces stay on the free models on purpose, because strangers drive them: chat with a published assistant by an anonymous member of the public, and the Studio AI gateway that serves the AI features inside a published site to that site's visitors. Using the builder's key there would let anyone spend the builder's money; a later plan may add an explicit, capped opt-in.

## Amendment to ADR 0017

ADR 0017 holds "no secret held for anyone". From this ADR on, that excludes model keys a visitor chose to save under D1. Deploy secrets and end users' secrets and data are unchanged: Delegate still never holds them, and threat T19 stands as written.

## Threats

| Threat | Control |
|---|---|
| Key exfiltration through a model (prompt injection asks for the key) | The key is opened only inside the adapter's request; no prompt, tool result or event ever contains it; red-team area `byok` |
| Key in logs, events, traces or errors | `redactSecrets()` on every provider error body and fallback reason before storage; tests on echoed keys |
| SSRF through a custom base URL | `validateCustomBaseUrl` refuses link-local, loopback, private ranges and names that resolve to them, except loopback on a self-hosted owner deployment |
| Cross-workspace read of a credential | FORCE RLS on `model_credentials`, row id as AES-GCM additional data so a sealed blob moved to another row fails to open |
| Spend runaway | Per-run and per-month caps enforced by `Budget` and the durable `model_spend` ledger; token cap when no price is known |

## Consequences

- Delegate now holds encrypted model keys; losing `DELEGATE_ENCRYPTION_KEY` makes every saved key unreadable, and visitors must paste them again.
- A run on a user key costs the user money, so every screen that starts such a run shows the cap and the estimate with its formula.
- The free chain stays the default and the fallback; a visitor with no key sees no change.

## Not verified (labelled in the product until checked live)

- The Bedrock API key prefix.
- Vertex AI express-mode API keys.
- Tool calls through xAI's chat completions endpoint.
