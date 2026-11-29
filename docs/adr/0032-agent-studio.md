# ADR 0032: Agents in Studio (spec v2, own knowledge, memory, embed, API keys, bundles)

- Status: Accepted
- Date: 2026-11-29
- Builds on: ADR 0027 (bring your own model keys), ADR 0029 (embeds), ADR 0030 (agents and interoperability)

## Context

Saved agents (ADR 0030) ran only from their builder page, with one instruction field, a model role and at most six knowledge references. Visitors want to build an agent next to a site in Studio, give it one identity that holds on every channel, feed it files, let it remember people, put it on any site with one script tag, call it from their own servers, and move it between workspaces.

## Decision

**1. Spec version 2, backward compatible.** `AgentSpecSchema` accepts `version` 1 or 2 and six optional fields: `identityPrompt`, `workField` (domain, scope, responsibilities), `knowledgePrompt`, `memory` (enabled, per visitor, shared, retention up to 90 days), `model` (`free`, or `own` with a credential id, provider, model and effort) and `share.public`. No top-level default was added, so a stored version 1 spec parses to the same object and its stored hash still matches its runs. An absent `model` keeps the workspace's role settings; the builder writes `free` for new agents.

**2. One prompt frame for every channel.** `custom-agent.system.v2.md` frames the identity, work field, instructions and knowledge rules; chat, embeds, the API, A2A and MCP all run the same `custom-agent` mission with the stored spec, so they behave the same.

**3. The work field is a runtime guard.** When a spec has a work field, a small `fast` call (`custom-agent.scope.v1.md`, `AgentScopeVerdictSchema`) classifies the message. Off-field messages get no tools at all and the steering addendum `custom-agent.steer.v1.md`; the decision is an `agent.message` event from `scope-guard`. A failed check answers normally (fail open on availability, never on tools: the policy is unchanged).

**4. The assigned model resolves on the server.** The web runner reads `spec.model` from the run input and `loadRunCredentials` builds a `RunByok` with that one credential for every role, scoped to the run's workspace. An embed run on another site runs as the agent's owner (`resolve_public_agent`, SECURITY DEFINER), so the owner's key is opened server-side only; nothing about it reaches the page.

**5. Own knowledge.** Files (text, Markdown, CSV, JSON, HTML, PDF through `unpdf`, DOCX through `mammoth`), https pages (SSRF-guarded fetcher, robots.txt) and text are chunked into the existing knowledge store under the collection `agent:<agentId>` and retrieved with the existing hybrid search at answer time; passages are cited. As with crawled sites, every chunk passes the quarantine module's injection detector at index time (flagged chunks are never retrieved) and reaches the model only inside an untrusted, fenced passage block. `agent_knowledge` keeps per-source status, chunk counts, the failure reason and the extracted text for export.

**6. Memory.** `agent_memories` holds per-visitor facts (keyed by a SHA-256 of agent and visitor id) and shared facts, with an expiry. After each reply a capped `fast` call (`custom-agent.memory.v1.md`, `AgentMemoryExtractionSchema`, at most 5 facts of 200 characters) proposes facts; code drops duplicates, injection-shaped text and scopes the settings switch off. Recalled facts enter the user turn as data. Owners list, edit, delete and clear them.

**7. Embed, link and API.** `widget.js` takes `data-agent`, `data-theme`, `data-accent`, `data-position` and `data-label`; `/embed/<id>` serves public agents first, assistants second, and is the share link. Embed messages are same-origin from the frame, rate-limited per address and per workspace, and never offer side-effecting tools (the `embed` channel turns approvals to deny). `POST /api/v1/agents/{agentId}/chat` waits for the reply and accepts a workspace token or a per-agent key (`dlgak_`, `agent_api_keys`, `resolve_agent_api_key`) that works for that one operation and agent only.

**8. Bundles.** `AgentBundleSchema` (format `delegate.agent-bundle`, schema version 1) carries the portable spec without the credential id, the exported model, knowledge text with source metadata and named `sections`. Import maps an own-key model onto a usable key of the same provider in the target workspace, or free; drops connectors and assistants that do not exist there; turns public sharing off. `registerAgentBundleSection(name, { exportFor, importInto })` lets other features add sections.

**9. Flags.** `INTEROP.agentStudio` and `INTEROP.agentEmbed`, both on.

## Consequences

- Migration `0033_agent_studio`: three FORCE-RLS tables, two definer functions, and a unique `(id, workspace_id)` on `custom_agents` for composite foreign keys; all three cascade from `custom_agents`, so `delete_workspace_data()` needs no change.
- Uploads are not read by the LLM quarantined reader at index time (that would cost a model call per chunk on free models); they follow the crawled-site path described in point 5.
- Conversation history inside one embed or API conversation is not replayed to the model yet; memory carries facts across conversations.
