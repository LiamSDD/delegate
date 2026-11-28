# ADR 0029: Embeds

- Status: Accepted
- Date: 2026-11-28
- Builds on: ADR 0017 (Studio, amendment A3), ADR 0024 (code tier), ADR 0026 (public links on a separate origin), ADR 0011 (approvals of exact bytes)
- Amends: ADR 0017 A3 ("code-tier output is never publicly hosted") for static builds served as embeds

## Context

The owner asked that every Studio build can be put on the owner's own site through Delegate's own embedding API (spec `docs/superpowers/specs/2026-11-28-m7-any-model-any-build-design.md`, decision D8). ADR 0017 A3 allows exactly one public path: kit pages as 72-hour public links on the separate public origin of ADR 0026, and it forbids hosting code-tier output publicly. An embed is a different shape: a build that runs inside an iframe on a site its owner names, for as long as the owner keeps it, so it needs its own rules for which sites may frame it, which bytes it serves and how fast it can be withdrawn.

The owner decided on 2026-11-28 that Delegate has no login and no guest or demo distinction in anything a visitor sees, that every feature is free and open to every visitor, and that abuse limits stay on the server and out of sight. D8 as first written kept embeds for workspaces with a connected GitHub user; that gate is replaced below by the scan, the owner's approval of the exact bytes, the origin list, quotas and revocation.

## Decision

### 1. The resource

- An **embed** is a row that pins one build of one project and lists the sites that may frame it. `kind` is `static` (a pinned version whose files Delegate serves) or `deployment` (an https address of the owner's own deployment, which Delegate never serves). `status` is `pending`, `active`, `revoked` or `blocked`.
- **Origins:** at least 1 and at most 10, each a plain `https://host[:port]`. Upper case and a trailing slash are normalised away (lower case, no trailing slash). A path, a query, a fragment, user info, a wildcard (`*`) or `http:` is refused, with the field named. There is no "any site" option.
- **Limits** (`EMBED_LIMITS`): 10 origins an embed, 5 embeds a project, 25 a workspace, 60 s at the CDN, frame heights from 120 to 4000 px. Creating an embed also takes per-address and global daily allowances through the existing quota store; a refusal says only "Busy right now, try again in a minute".
- **Who may create one:** every visitor's workspace, by the owner's decision above. Embed rows belong to their workspace: they are erased by `delete_workspace_data()` with everything else, so a workspace without a login loses its embeds when its data is removed after 90 days.

### 2. Static embeds on the public origin

- Static output only: kit builds and `vite-react` builds, the same files the isolated preview route already serves. Server builds (`next-app`, `next-fullstack`, `node-api`) are never served by Delegate (section 4).
- Served by the separate public origin of ADR 0026, `STUDIO_PUBLIC_ORIGIN` (`apps/public-sites`), at `/e/<embedId>/` for the document and `/e/<embedId>/assets/…` for its scripts and styles, plus `/e/<embedId>/meta.json` for the loader (kind, frame address and origins, no content). With `STUDIO_PUBLIC_ORIGIN` unset every embed entry point says "Embeds need a public address that is not set up yet" (`EMBED_COPY.originUnset`) and creates nothing.
- Every content response carries the Studio isolation header set (`studioContentHeaders`: `sandbox allow-scripts`, `default-src 'none'`, scripts and styles only from the embed's own `assets/`, `connect-src 'none'`, `form-action 'none'`, the permissions policy, `nosniff`, `no-referrer`, `noindex`) and `PUBLIC_ORIGIN_HEADERS`, with one change: **`frame-ancestors` lists the embed's origins exactly**, in place of `'self'`. An entry is checked again when the header is built: one origin, no space, no `;`, no quote, no wildcard. `decideContentRequest` still applies, so a document is served only into a frame and an asset only as a script or style.
- **Cache:** content and `meta.json` responses send `Cache-Control: public, max-age=0, s-maxage=60` and nothing longer, so a CDN copy outlives a revocation by at most 60 s. Unknown, pending, blocked and revoked embeds answer `404` with "This embed was removed by its owner" (`EMBED_COPY.revoked`) and `Cache-Control: no-store`.
- **Exact bytes.** Activation stores a snapshot of the files that were scanned and approved (path, media type, SHA-256, bytes; at most 64 files and 2 MB, counted in the Studio storage total like a build). The public origin serves only that snapshot, through a definer function, so the bytes a visitor sees are the bytes the owner approved, whatever happens later to the project's head build or to the kit. The output hash is `sha256` over the sorted `"<sha256>  <path>"` lines of the served files, the formula kit manifests and code builds already use, and Postgres recomputes it before it stores a snapshot.

### 3. Activation is a run (`studio-embed`)

- Mission `studio-embed`, input `{ embedId, versionId? }`, a fixed plan of four steps: **collect** the exact files of the version (a kit version recompiled and refused if its bytes differ from the stored version; a `vite-react` version from its stored build; any other template refused as `static_only` before a scan), **scan** them with the public scan rules of ADR 0026 (`PUBLIC_SCAN_RULES`, verdict recomputed with `publicScanVerdict`; a scanner result for other bytes counts as blocked), **approve** (policy `studio-embed`: `site.publish` always asks, every other side effect denied, zero spend; the request carries the output hash and the file list; only a person can approve), and **activate**.
- Events: `studio.embed.scanned` (the verdict and findings for one embed and output hash), `studio.embed.activated` and `studio.embed.revoked`. The fold refuses an activation without a passing scan of the same embed and output hash in the same run. Postgres refuses it too: `activate_studio_embed()` stores a snapshot only when the run's event log holds a passing scan and a person's approval for the same embed and hash.
- A scan that blocks a pending embed sets it `blocked`; no approval is asked. **Re-pointing** an active embed to another version runs the same mission with that `versionId`: the row keeps serving the old version until the new one passes the scan and is approved, and a failing or declined new version leaves the old one active. It is started by `POST /api/studio/embeds/<id>/activation` `{ versionId }` (a built version of the same project, checked before the run is created; `409 unchanged` when the embed already shows it, `409 run_active` while a scan or activation is running), REST v1 `POST /api/v1/embeds/{embedId}/activation` (the head when no version is named), `embeds.updateVersion` in the SDK, `delegate studio update-embed` and the Embed panel's **Update to this version**. The embed keeps its id, snippet and slot in the per-project limit.
- Revocation sets `revoked` at once; `resolve_studio_embed()` refuses anything not `active`, and the 60 s CDN bound applies.

### 4. Deployment embeds

- A server build is embedded from the owner's own deployment. Delegate stores an `https` URL that it validates without fetching its content: no user info, a standard port, a host name (not an IP literal) that is not `localhost` or an internal name and does not resolve to a private, loopback, link-local or metadata address (`deployment_url_invalid`, `deployment_url_private`, `deployment_url_not_https`). Because Delegate never requests the address, a redirect it serves is followed only by the visitor's browser, inside the sandboxed frame, and never reaches Delegate's network.
- Delegate serves only the loader and `meta.json` for it. It never proxies the deployment, so it never carries the deployment's cookies or its users' data (T19 unchanged). The deployment's own headers decide who may frame it; the loader's origin check gives the honest message.

### 5. The loader and its contract

- One script on the public origin: `<script src="https://<public>/embed.js" data-embed="<id>" async></script>`, served as `text/javascript` with `Cross-Origin-Resource-Policy: cross-origin` and `Cache-Control: public, max-age=300`; it holds no per-embed state.
- It reads `/e/<id>/meta.json`. On a page whose origin is not listed it shows "This embed is not allowed on this site" (`EMBED_COPY.notAllowed`) with `textContent` and inserts no frame; the `frame-ancestors` header is the control, the loader only explains it. Otherwise it inserts one `iframe` with `title="Embedded app made with Delegate"`, `loading="lazy"` and `sandbox="allow-scripts"` for a static embed, or `allow-scripts allow-forms allow-same-origin allow-popups` for a deployment, which is the owner's own site and origin.
- Resizing is a typed `postMessage` handshake (`EmbedFrameMessageSchema`): `{ type: "delegate-embed:ready", embedId }` and `{ type: "delegate-embed:resize", embedId, height }`. The loader accepts a message only from its own frame's `contentWindow`, from the frame's expected origin (`null` for the sandboxed static frame, the deployment's origin otherwise), for its own embed id, and only if it parses once a numeric height is clamped to 120..4000. Builds post their height only when served under `/e/` inside an opaque frame: the kit runtime and the `vite-react` template share one source (`packages/studio-kit/src/runtime/embed-resize.ts`); the template loads its copy from a template-owned file that model output cannot overwrite. Changing the kit runtime bumped the kit to 1.1.0, so live public pages are rechecked rather than withheld.

### 6. Storage and surfaces

- Postgres (migration `0022_studio_embeds.sql`): `studio_embeds`, `FORCE ROW LEVEL SECURITY`, members read their workspace's rows and operators write them; `resolve_studio_embed(embed_id)` and `read_studio_embed_file(embed_id, path)` return only `active` rows and are the only things the public reader role (`delegate_public_reader`, migration 0017) may execute on embeds; it cannot select from the table. `studio_embed_quota_ok(workspace_id, project_id)` checks the per-project and per-workspace caps. The table is in `delete_workspace_data()`.
- The embed API: `/api/studio/projects/<id>/embeds` (list, create), `/api/studio/embeds/<id>` (read, change origins, revoke) and `/api/studio/embeds/<id>/decision` (the owner's approval of the scanned bytes) in the web app; browser writes need `Sec-Fetch-Site: same-origin`, and the decision route takes a browser session only: any `Authorization` header is refused with 403 before the session is read (`embedWriteRefusal`, red-team case `em-015`), so an API token, the CLI or an MCP client can create an embed but never approve it, and revoking works even while the public origin is unset. Revocation is recorded as a `studio.embed.revoked` event in a short run of its own; REST v1 `/api/v1/studio/**` and `/api/v1/embeds/**` with OpenAPI, SDK, CLI and MCP methods. Everything sits behind `STUDIO.embeds` in `apps/web/src/flags.ts`, off until the red-team area `studio-embed` (case prefix `em`) has at least 12 cases and 0 successful attacks.

## Alternatives rejected

- **Proxying server builds through the public origin.** The public origin would carry the deployment's cookies and its end users' data, against T19, and would turn Delegate into an open proxy for any address an owner typed.
- **Serving embeds from Delegate's own origin.** A framed build next to Delegate's session would put T14's header discipline on a page any site can frame, and one abusive embed could get Delegate's domain flagged.
- **Wildcard or "any site" origins.** Any page could then frame a build under its own chrome, which is the clickjacking and phishing case T21 exists for.
- **Recompiling or reading the project's head build on each request** (the public-link path of ADR 0026). The code store keeps only the head build of a project, and a kit update can change the bytes, so a pinned embed would silently serve bytes nobody scanned. The snapshot costs storage, bounded by the caps above.
- **Keeping embeds for workspaces with a connected GitHub user** (D8 as first written). Superseded by the owner's 2026-11-28 decision; the controls in sections 2 and 3 do not depend on who the owner is.

## Consequences

- Code-tier static output is now publicly reachable, but only as an embed: scanned, approved, framed only by listed sites and withdrawn within 60 s. Share links (`/p/<slug>`) stay kit-only, as A3 says.
- The public scan rules were written for kit output; a `vite-react` bundle is minified script, so `remote-script` and `inline-handler` see less of what it does at run time. The sandbox CSP (`connect-src 'none'`, no forms, no frames, no remote scripts) is what bounds a hostile bundle; residual risk for T21 is low.
- The public origin's role now executes four functions instead of two; a leaked connection string still reveals only what is already public.
- Embeds add no paid service: the public origin is the second free Vercel project of ADR 0026, and snapshots count against the Studio storage budget.
