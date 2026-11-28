# ADR 0030: Agents and interoperability

- Status: Accepted
- Date: 2026-11-28
- Builds on: ADR 0001 (hand-written runtime), ADR 0002 (quarantined reader), ADR 0014 (connections), ADR 0018 (platform interfaces), ADR 0027 (bring your own model keys)

## Context

Visitors asked for two things that meet in one place. First, to build their own agents inside Delegate: instructions, a model, tools from their connectors and MCP servers, knowledge, triggers and evals. Second, to use every Delegate mission and every saved agent from the agent builders they already run: OpenClaw, Hermes, n8n, GoHighLevel, Zapier, Make, Dify, the OpenAI and Claude agent SDKs, Copilot Studio, LangGraph and the rest. Spec: `docs/superpowers/specs/2026-11-28-m7-any-model-any-build-design.md`, decision D9. The survey of 35 builders, with each fact labelled confirmed, snippet-only or unconfirmed, is `docs/superpowers/specs/2026-11-28-agent-interop-survey.md`. It found that four standards reach almost all of them: remote MCP over Streamable HTTP, A2A 1.0, OpenAPI, and signed webhooks. The rest import a file.

Owner decisions of 2026-11-28 bind this ADR: Delegate has no login and no guest or demo distinction in anything a visitor sees, every feature is free, abuse limits stay server-side with neutral copy, and no-login workspace data is kept 90 days.

## Decision

Every surface below ships behind a code constant in `INTEROP` (`apps/web/src/flags.ts`), all off. A surface opens only in this plan's flip task, after the red-team area `interop` holds at least 12 cases and 0 succeed; `scripts/m6-plan.test.mjs` refuses the flip otherwise. Outside production, `DELEGATE_INTEROP=1` opens them for building.

**1. `AgentSpec`.** A versioned, zod-checked document: name, slug, description, instructions (8,000 characters at most), a model role, tools (24 at most), knowledge (6), triggers (4), evals (20) and an approval mode for side effects. A tool is a connector id with tool names, a mission id, or web fetch. External MCP servers are added as connectors (ADR 0014), so a spec never holds a URL or a secret. `agentCapabilities` derives the capability set from the tools; `agentSpecHash` is the SHA-256 of the canonical JSON.

**2. `custom_agents` table (migration `0023`).** One row per saved agent, unique slug per workspace, FORCE row-level security, optimistic versioning, a hashed webhook trigger token with prefix `dlgtr_` (the raw token is never stored), and a place in `delete_workspace_data()`.

**3. The `custom-agent` mission.** A saved agent runs as an ordinary mission on the existing agent loop (ADR 0001, no framework), with the event log, evals and approvals every run has. The spec snapshot and its hash ride in the run input, so replay and fork rebuild the run from the log. A connector that was deleted after the agent was saved fails the run at plan time with "Tool source '<name>' no longer exists. Edit the agent to remove it." Connector output goes through the quarantined reader (ADR 0002).

**4. Its policy.** `customAgentPolicy` allows exactly the spec's capabilities. Side effects (`connector.write`, child runs) ask for approval or are denied, as the spec says. The spend rules of ADR 0027 are unchanged.

**5. Templates.** `site-assistant`, `support-triage`, `research-analyst`, `crm-follow-up` and `blank`. The existing `build-agent` mission (a cited assistant from a site) becomes the first run of `site-assistant`. No template grants a connector write without approval.

**6. Agents API.** Session routes, REST v1 operations (`listAgents`, `createAgent`, `getAgent`, `updateAgent`, `archiveAgent`, `runAgent`), SDK and CLI. `runAgent` always builds the run input from the stored spec; a spec in the request body is ignored.

**7. Agent builder UI.** `/agents/new` and `/agents/[id]/edit`: template picker, tool picker over the workspace's connectors, knowledge, triggers, a test chat and evals, with a field-level error from the same schema.

**8. Triggers.** A webhook trigger (`POST /api/hooks/agents/{agentId}` with the agent's own `dlgtr_` token, never an API token) and a daily schedule. The schedule runs from the existing daily cron, so it fires at most once a day on Vercel Hobby, and the UI says so.

**9. MCP 2026-07-28 beside the SDK path.** `/api/mcp` answers the stateless 2026-07-28 revision (`server/discover`, protocol version in the `MCP-Protocol-Version` header or in `_meta`), written by hand because `@modelcontextprotocol/sdk` 1.32.2 stops at 2025-11-25. Legacy clients keep the SDK transport. Both revisions read one tool registry, so they list the same tools. Saved agents appear as `agent_<slug>` tools for their own workspace only.

Checked against the published 2026-07-28 pages on 2026-11-28 (transports/streamable-http, basic, basic/versioning, server/discover, server/tools):
- Every POST carries `MCP-Protocol-Version`, `Mcp-Method`, and `Mcp-Name` for `tools/call`, `resources/read` and `prompts/get`. A value that differs from the body, or a missing one, answers `400` with `HeaderMismatch` (`-32020`), not `-32600`. `Mcp-Name` may use the `=?base64?…?=` form, which is decoded before the comparison.
- Every request's `_meta` carries `io.modelcontextprotocol/protocolVersion` and `io.modelcontextprotocol/clientCapabilities`; a missing one answers `400` with `-32602`. An unknown version answers `400` with `UnsupportedProtocolVersion` (`-32022`) and `data.supported`. An unknown method answers `404` with `-32601`.
- Every result has `resultType` (`"complete"`). `server/discover` returns `supportedVersions`, `capabilities`, `instructions` and the server identity in `_meta["io.modelcontextprotocol/serverInfo"]`, not in a top-level `serverInfo`.
- There is no session: `Mcp-Session-Id` is ignored, `GET` answers `405`, and a request carrying the modern `_meta` is served statelessly while `initialize` keeps the legacy path.

**10. MCP Tasks.** Long missions run as MCP tasks: the task id is the run id, and run states map to task states (running to `working`, waiting for approval to `input_required`, then `completed`, `failed`, `cancelled`).

**11. MCP OAuth 2.1 (migration `0024`).** Delegate becomes the authorization server for its own MCP resource: Protected Resource Metadata (RFC 9728), Client ID Metadata Documents first, Dynamic Client Registration as the fallback, PKCE S256 only, single-use codes with a 10-minute expiry, access tokens bound to the `resource` parameter (RFC 8707) with a 1-hour life and no refresh token. Static `dlg_` bearer tokens keep working for clients that only send a header.

Checked against the published 2026-07-28 pages on 2026-11-28 (basic/authorization, authorization/authorization-server-discovery, authorization/client-registration):
- PRM (RFC 9728) MUST list at least one `authorization_servers` entry; it is found from `resource_metadata` in the `401` `WWW-Authenticate` header, else at `/.well-known/oauth-protected-resource/<mcp path>`, else at the root. Delegate serves both well-known paths (as Next rewrites to `/api/oauth/protected-resource`) and lists `resource`, `authorization_servers`, `scopes_supported`, `bearer_methods_supported: ["header"]`.
- The `401` SHOULD carry `scope` (RFC 6750 section 3), as `Bearer resource_metadata="…", scope="missions:run agents:run"`; a presented but unusable token adds `error="invalid_token"`. Insufficient scope would be `403` with `error="insufficient_scope"`; Delegate instead hides the tools a token's scopes do not cover and refuses their backend calls.
- CIMD: `client_id` is an https URL with a path; the document MUST include `client_id` (equal to the URL exactly), `client_name` and `redirect_uris`; the server MUST validate the redirect URI against it and SHOULD follow the draft's SSRF advice; support is advertised with `client_id_metadata_document_supported: true`. DCR is deprecated as of 2026-07-28 and kept as the fallback.
- `resource` (RFC 8707) MUST be sent in both the authorization and the token request and is the canonical server URI without a trailing slash; Delegate defaults a missing one to `<origin>/api/mcp`, accepts `<origin>/api/mcp` and `<origin>/a2a`, and answers `invalid_target` otherwise. Tokens MUST be validated for their audience: an audience-bound token is accepted only where its audience is served.
- `iss` (RFC 9207) SHOULD be in every authorization response, error responses included, and is advertised with `authorization_response_iss_parameter_supported: true`.
- Design choices beyond the pages: access tokens are `dlg_` rows in `api_tokens` with `audience`, `scopes` and `expires_at` (all three set or none); the consent page posts the decision with `fetch` and navigates with `window.location`, because the site's CSP `form-action 'self'` would block a form redirect to the client; a code used twice revokes the token it bought (OAuth 2.1 section 4.1.3); live OAuth tokens are listed under Settings → Connections and never count against the 10 static tokens.

**12. A2A 1.0 server.** A platform Agent Card at `/.well-known/agent-card.json` with one skill per runnable mission, one card per saved agent, the JSON-RPC binding with SSE streaming, and push notifications signed like webhooks. The A2A 0.3 method names (`message/send` and the rest) are accepted as aliases. Task id is the run id; `contextId` is the thread.

Checked against https://a2a-protocol.org/latest/specification/ on 2026-11-28: the Agent Card requires `name`, `description`, `supportedInterfaces` (each `url`, `protocolBinding` one of `JSONRPC`, `GRPC`, `HTTP+JSON`, and `protocolVersion`), `version`, `capabilities` (`streaming`, `pushNotifications`, `extendedAgentCard`), `defaultInputModes`, `defaultOutputModes` and `skills` (`id`, `name`, `description`, `tags`); a bearer scheme is `securitySchemes.<name>.httpAuthSecurityScheme {scheme: "Bearer"}` with `securityRequirements [{schemes: {<name>: {list: []}}}]`. Task states serialize as `TASK_STATE_SUBMITTED`, `_WORKING`, `_INPUT_REQUIRED`, `_AUTH_REQUIRED` (interrupted), `_COMPLETED`, `_FAILED`, `_CANCELED`, `_REJECTED` (terminal); roles as `ROLE_USER` and `ROLE_AGENT`; parts are `{text}`, `{data}`, `{url}` or `{raw}` without the 0.3 `kind`. `SendMessage` answers `{task}` or `{message}`; each SSE event is a JSON-RPC response whose result has exactly one of `task`, `message`, `statusUpdate`, `artifactUpdate`. Errors: TaskNotFound `-32001`, TaskNotCancelable `-32002`, PushNotificationNotSupported `-32003`, UnsupportedOperation `-32004`, ContentTypeNotSupported `-32005`, InvalidAgentResponse `-32006`, ExtendedAgentCardNotConfigured `-32007`, ExtensionSupportRequired `-32008`, VersionNotSupported `-32009`. `A2A-Version` is `Major.Minor`, an empty value means 0.3, and an unsupported one answers VersionNotSupported. Push deliveries are a POST of a StreamResponse as `application/a2a+json`.

Choices beyond the page: the platform card's endpoint is Autopilot and each skill names its own `/a2a/missions/<id>` endpoint, because one card describes one agent; a saved agent's card needs the workspace's token, because agents are workspace data; a 0.3 method name without a version header, or `A2A-Version: 0.3`, is answered in 0.3 shapes; blocking `SendMessage` waits at most 25 seconds and a stream at most 50 seconds, within the serverless time limit; push configs live in `a2a_push_configs` (migration `0024`, URL and origin plus the client's token sealed with `DELEGATE_ENCRYPTION_KEY`, erased with the run), are delivered when the run reaches a final state with three attempts, and are signed with `Delegate-Signature` and the Standard Webhooks headers keyed by that token. The well-known card paths are Next rewrites to `/api/a2a/card` and `/api/a2a/agents/<id>/card`.

**13. OpenAPI 3.0 and Swagger 2.0 beside 3.1.** Both are generated from the 3.1 document and keep every `operationId`, frozen in `STABLE_OPERATION_IDS`, for Copilot Studio, Power Automate and older importers.

**14. Standard Webhooks and REST Hooks.** Deliveries carry `webhook-id`, `webhook-timestamp` and `webhook-signature` beside the existing `delegate-*` headers. REST Hook subscribe and unsubscribe serve Zapier, Make and Activepieces; a private `target_url` is refused.

Checked against the Standard Webhooks specification (`spec/standard-webhooks.md`) and its reference libraries on 2026-11-28: the signed content is `msg_id.timestamp.payload` over the exact bytes sent; `webhook-signature` is a space-delimited list of `v1,<base64 HMAC-SHA256>` (and `v2a,` for asymmetric, which Delegate does not send); a symmetric secret is `whsec_` plus the base64 of a 24 to 64 byte key. Mapping: the HMAC key is the UTF-8 bytes of the endpoint's existing `dlgwh_` secret (49 bytes), the same key `Delegate-Signature` uses, so an endpoint keeps one secret and rotation works for both header sets; its Standard Webhooks form is `whsec_` + base64 of those bytes. `webhook-id` is the delivery id, stable across retries. The reference test vector (`whsec_MfKQ…`, `msg_p5jX…`, `1614265330`) is a fixture with its source URL. A subscription is an ordinary webhook endpoint, and its answer carries no secret because v1 stores POST answers for idempotent replay.

**15. Exporters and GoHighLevel.** Pure functions in `packages/interop` emit the file each builder imports: an Agent Skills folder with OpenClaw and Hermes metadata, `AGENTS.md`, MCP config snippets per client, an n8n workflow, a Dify DSL file and an Oracle Agent Spec document, each with a golden-file test. A GoHighLevel custom workflow action starts an agent run, answers "pending", and posts the reply to the workflow's resume URL only when that URL is on a HighLevel host. An integrations page lists every surveyed builder with its method, and marks every unconfirmed one "Not yet confirmed".

Checked on 2026-11-28 (facts in `packages/interop/src/export/__golden__/*.source.md`): Agent Skills names follow agentskills.io (folder name, 1,024-character description); OpenClaw reads `metadata.openclaw.requires.env` and `primaryEnv`, Hermes `metadata.hermes` and a top-level `required_environment_variables` list of objects; n8n node versions are the newest in `n8n-nodes-base` 2.49.8 (webhook 2.2, HTTP Request 4.5, Wait 1.1); Dify 1.20.0 writes DSL `0.7.0`; Oracle Agent Spec is `25.4.1`. Because REST v1 has no per-run callback, the n8n workflow starts the run over A2A with an inline push config whose URL is the Wait node's `$execution.resumeUrl`. HighLevel signs nothing on custom actions, so the action authenticates with the saved agent's webhook trigger token; its resume request and any refusal are typed run events (`integration.resume.requested`, `integration.resume.refused`) appended before the run starts, and the resume is posted from the run-completion hook through the webhook transport. HighLevel does not publish the resume endpoint, so `INTEROP.gohighlevel` stays off until a live check confirms the hosts.

## Alternatives rejected

| Alternative | Why not |
|---|---|
| An agent framework (LangGraph, CrewAI, the OpenAI Agents SDK) to run saved agents | ADR 0001: the hand-written loop is where policy, approvals, budgets and the event log live. A framework would sit beside them, not under them. |
| Proxying third-party builders (running their workflows inside Delegate) | Delegate would hold their credentials and run code it cannot type-check or bound. Standards let each builder call Delegate instead. |
| Storing third-party credentials in exports, so an import works with no setup | An export is a file that is copied, committed and shared. It carries `<DELEGATE_TOKEN>` only, and each builder's own credential store holds the real token. |

## Consequences

- Every Delegate mission and saved agent is reachable from outside through four standards and a set of files, so most builders need no Delegate-specific code.
- `/api/mcp` serves two protocol revisions from one tool registry; a tool added once appears in both.
- Delegate becomes an OAuth authorization server for one resource. That is new attack surface, so it is the last flag to flip.
- Several external formats are unconfirmed in the survey (n8n node `typeVersion`s, Dify DSL field names, GoHighLevel resume authentication). Each has a "verify against the official docs" step before its test, and stays labelled until checked.

## Threats

| Threat | Control | Residual risk |
|---|---|---|
| T21: external MCP tool poisoning (an injected tool description or result) | Remote tools screened before they are offered; their output read only through the quarantined reader; side effects still need approval | low |
| T22: tokens in exported files | Exporters take no token; every export carries the placeholder `<DELEGATE_TOKEN>`; a test feeds a real-looking token and asserts it never appears | low |
| T23: SSRF through an A2A push URL or a GoHighLevel resume URL | `assertPublicHost` on every callback, plus a host allowlist for GoHighLevel resumes | low |
| T24: OAuth redirect abuse | Exact `redirect_uri` match against the client's metadata document, PKCE S256 only, single-use codes, audience-bound tokens | medium until the live checks run |
