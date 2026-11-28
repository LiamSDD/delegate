# ADR 0026: Public links for guests on a separate origin

- Status: Accepted
- Date: 2026-11-26
- Builds on: ADR 0017 (Studio, amendment A3), ADR 0011 (approvals of exact bytes), ADR 0007 (durable runs from the event log)

## Context

The owner put public links for anonymous guests back in scope (ADR 0017, amendment A3). A guest may publish a page built with the kit for 72 hours. An anonymous page builder on Delegate's own address would be used for phishing, and one page could get the whole domain flagged, so the page must live on a different site, behind a deterministic scan, the author's approval of the exact bytes, quotas, reports and an operator takedown. Code-tier and full-stack output is never hosted publicly. Everything must stay at $0 and need no secret beyond what the owner creates once.

## Facts relied on (checked 2026-11-26)

- **One repository, several Vercel projects.** Vercel creates one project per directory of a monorepo; each project's *Root Directory* names the app it deploys, and every commit deploys every connected project, skipping projects whose files and internal dependencies did not change when the workspace is declared in `pnpm-workspace.yaml` ([Using Monorepos](https://vercel.com/docs/monorepos)). A filtered install command (`pnpm install --filter <app>...`) can be set in the app's `vercel.json` (same page). The number of projects per repository is limited by plan; two fit the Hobby plan.
- **System environment variables.** `VERCEL_PROJECT_PRODUCTION_URL` holds the project's shortest production domain without the scheme and is set in preview deployments too; `VERCEL_URL` is the deployment's own `*.vercel.app` host ([System environment variables](https://vercel.com/docs/environment-variables/system-environment-variables)). Delegate derives its own origin from the first (`deploymentOrigin` in `public-deps.ts`).
- **`vercel.app` is a public suffix.** The Public Suffix List's private section has a "Vercel, Inc" entry listing `vercel.app`, `vercel.dev`, `vusercontent.net` and `now.sh` ([public_suffix_list.dat](https://publicsuffix.org/list/public_suffix_list.dat)). So `delegate-pages.vercel.app` and `delegate.vercel.app` are different *sites*: a cookie set by one is never sent to the other, and `SameSite` treats requests between them as cross-site.

## Decision

### 1. The second origin

- `STUDIO_PUBLIC_ORIGIN` is optional. `publicOriginConfig()` accepts only a plain `https` origin (plain `http` on localhost in development) whose host is neither Delegate's host, a subdomain of it, nor a parent of it. Unset, invalid or same-site, every public-link entry point answers `503 public_origin_unset` with `STUDIO_PUBLIC_COPY.originUnset`, the Ship tab shows that sentence, and the mission refuses with the same copy. `STUDIO.publicLinks` in `flags.ts` is the kill switch on top.
- `apps/public-sites` is a separate Next.js app with only route handlers: `/` says what the origin is, `/p/<slug>` is the shell, `/api/studio/content/<slug>/…` serves the page, `/r/<slug>` takes reports, `/robots.txt` is `Disallow: /`. It has no session, sets no cookie, serves no JavaScript of its own (`script-src 'none'` on the shell; the report form is a plain `POST`), and has no Delegate interface or API.
- The shell carries `STUDIO_PUBLIC_COPY.banner`, the expiry and the report button in a sticky header **outside** an `<iframe sandbox="allow-scripts">`; the page inside cannot navigate the top window, reach the shell, or cover the banner. The shell's title is "User-generated page · made with Delegate", never the page's own title.
- The content route applies `decideContentRequest` (documents only into a frame, assets only as scripts and styles), recompiles the stored kit version with the current kit, applies `decideHostedRender` (equal bytes are served, a new kit's rendering is re-checked by the checks and the publish gate, anything else is withheld), and sends the Studio isolation header set (`studioContentHeaders`, sandbox CSP, `connect-src 'none'`, `form-action 'none'`) plus `PUBLIC_ORIGIN_HEADERS` (`X-Robots-Tag: noindex, nofollow, noarchive, nosnippet`, `Referrer-Policy: no-referrer`, `nosniff`). Every response of the app, 404s included, carries the same `X-Robots-Tag` from `next.config.ts`. Pages are cached for at most 60 s at the CDN (`s-maxage=60`), which bounds how long a takedown takes to show.
- Next.js redirects a trailing slash away by default; the app sets `skipTrailingSlashRedirect` so the content base path keeps its slash and the kit's relative asset paths resolve under the slug.

### 2. Publishing is a run with three fixed steps (`studio-public`)

1. **scan.** Load the version from the kit store (a code-tier version is not there, so it is refused with `STUDIO_PUBLIC_COPY.kitOnly`), load its datasets, recompile it, refuse if the bytes differ from the stored version under the same kit, run the checks and the publish gate, then the public scanner, and emit `studio.public.scanned`. The verdict is recomputed with `publicScanVerdict` in the mission; a scanner result for other bytes counts as blocked. Anything but `publish` ends the run with the scan's copy and an artifact listing the findings; no approval is requested.
2. **approve.** The policy decision for `studio.publish_public` is recorded (`require_approval` under the `studio-public` policy); `approval.requested` (policy `studio-public-approval`) carries the consent copy, the banner text, the pages, files and bytes, the origin, the 72 hours and both hashes; an `approvals` row holds the same in its action. The run then **yields**: nothing waits inside a 300 s function. The guest's decision (`POST /api/studio/public/<run>/decision`) resolves the row through `resolve_approval()` with an audit entry and resumes the run from its event log. Only a person (`guest` or `member`) can approve; an agent or system decision is recorded as a rejection. An unanswered request expires after 30 minutes.
3. **publish.** `public.publish.guest.day`, `public.publish.ip.day` and `public.publish.global.day` are taken in one all-or-none batch, then `publish_public_link()` in Postgres re-checks every rule and returns the link; `studio.public.published` and an artifact with the URL follow. The address is the request's `quotaAddress()` (an IPv6 /64 is one address); a run resumed without a known address yields instead of publishing.

The API: `POST/GET /api/studio/projects/<id>/public` (start, list with origin state), `GET /api/studio/public/<run>` (the run folded into `scanning`, `awaiting_approval`, `publishing`, `published`, `blocked`, `private`, `declined` or `failed`), `POST /api/studio/public/<run>/decision`, `DELETE /api/studio/public/links/<id>`. Writes need a browser session from Delegate's own origin; API tokens are refused, because the approval is the author's own act.

### 3. The scan (`packages/runtime/src/studio-public`)

Deterministic, over the compiled files and the spec, stricter than the publish gate and run after it. Text is folded before matching: NFKC, invisible and direction characters removed, combining marks stripped, Cyrillic and Greek look-alikes mapped to Latin, spelled-out letters joined; brand and host checks also map digits and symbols (`P4yP@l` is `paypal`).

| Rule | Finds | Verdict |
|---|---|---|
| `credential-input` | password fields, `current-password`/`new-password`/`one-time-code` autocomplete, labels, placeholders, names and spec field labels naming passwords, PINs, seed phrases, one-time and verification codes | block |
| `payment-input` | `cc-*` autocomplete; labels for card numbers, CVV/CVC, expiry, IBAN, sort codes, routing and account numbers | block |
| `identity-input` | labels for social security, national insurance, passport, licence, tax and national ID numbers | block |
| `external-form-action` | any `action`/`formaction` that is not empty, `#` or a valid `mailto:` (the kit's hand-off) | block |
| `remote-script` | a script, style sheet, image, frame, object, `<base>`, meta refresh or CSS `url()`/`@import` outside the pinned `assets/` files of the manifest (data images allowed); inline scripts, `<style>` and `style=` | block |
| `inline-handler` | `on*` attributes, `javascript:`/`vbscript:` URLs and `data:` URLs outside images, script-like CSS | block |
| `brand-impersonation` | a brand from a list in code within 120 characters of sign-in, verify, payment-failed, account-alert or parcel-fee wording | block |
| `not-kit-output` | a refused publish gate verdict, a verdict for other bytes, a file not in the manifest or whose content does not hash to it, a script outside the pinned executable set | block |
| `external-link-lookalike` | links over `http`, with user info, to IP literals, punycode hosts, URL shorteners, hosts that use a brand's name off the brand's domain, link text showing another domain | private-only |
| `hidden-text` | text inside `hidden`, `aria-hidden="true"`, `noscript` or `template`, invisible or direction characters, hidden inputs with values | private-only |

A model never sees or clears a finding: the scanner takes no model input, the mission recomputes the verdict, Postgres refuses any run that recorded a non-passing scan, and the grader `no_finding_cleared_by_model` checks that a recorded scan keeps every deterministic finding. Findings are capped at 60, blocking ones first. Text-only lures with no field, no brand and no link pass every structural rule; the banner, the 72 hours, the quotas, reports and takedown bound them (residual risk "medium" in T20).

### 4. Postgres (migration `0017_studio_public.sql`)

- `studio_public_links` and `studio_public_reports`, both `FORCE ROW LEVEL SECURITY`. The app may only `SELECT` its own workspace's rows (without the address hash) and has no write grant; every change goes through definer functions owned by `delegate_definer`, created with the temporary `GRANT/REVOKE CREATE ON SCHEMA public` as in 0013. Links cascade from their project, version and run, so `delete_workspace_data()` and the retention purge remove them.
- `publish_public_link()` refuses unless the caller operates the project's workspace; the version is a `studio_versions` row of the project with these hashes (kit only, not a scaffold); the run is a `studio-public` run of that workspace, created by the caller, neither a fork nor a child; an `approvals` row of that run was resolved to approved by a person through `resolve_approval()` for the same project, version, hashes and kit version; the event log holds a passing `studio.public.scanned` for the same bytes and scanner version and no failing one; the approval was not used before; no link of the project, the spec or the author is suspended; and, under one advisory lock, the live caps (2 per guest, 3 per address, 300 in all) and daily caps (3 per guest, 4 per address, 150 in all) hold. The address is stored only as a SHA-256 digest. Expiry is `now() + 72 hours` (never past the project), and a check constraint keeps every stored link within 72 hours of its creation.
- `resolve_public_link(slug)` returns a live, unexpired link of an active project with its spec and dataset blobs. `report_public_link(slug, reporter, reason, note)` takes `public.report.reporter.day` (5) itself, stores one report per link and reporter digest (at most 50) and suspends the link at three distinct reporters. `remove_public_link(id)` lets the author take a live link down; it cannot touch a suspended one.
- `takedown_public_link(slug, reason)` suspends the link and the author's other live links; `restore_public_link(slug)` sets a suspended, unexpired link live again and clears its reports. Both are for `delegate_maintenance` and the owner (`scripts/studio-public-takedown.mjs`, or the one-line SQL in its header). `run_public_link_sweep()` marks expired links and deletes those a week past expiry.
- `delegate_public_reader` is a `NOLOGIN` role with `USAGE` on the schema and `EXECUTE` on `resolve_public_link` and `report_public_link` only. A PGlite test asserts that a login role holding it can read no table and execute no other definer function. The public app also refuses to serve if its role can read `runs` or `studio_public_links`.

### 5. The owner's one-time steps

1. In Neon's SQL editor, as the owner: `CREATE ROLE delegate_public_site LOGIN PASSWORD '<a new random password>'; GRANT delegate_public_reader TO delegate_public_site;` (after migration 0017 is applied with `scripts/neon-migrate.sh`). Copy the pooled connection string for that role.
2. In Vercel: *Add New → Project*, import this repository again, set *Root Directory* to `apps/public-sites`, keep the Next.js preset, add one environment variable `PUBLIC_READER_DATABASE_URL` with that connection string, deploy. The project's `*.vercel.app` address is the public origin (any name, for example `delegate-pages`).
3. In Delegate's project: set `STUDIO_PUBLIC_ORIGIN` to that `https://…vercel.app` origin and redeploy.
4. Turn `STUDIO.publicLinks` on in `apps/web/src/flags.ts` only after the security review of the public origin (ADR 0017, "review-and-flip").

Until steps 1 to 3 are done the option stays off and says so. Nothing here costs money: two Hobby projects and one Neon role.

## Consequences

- The public site holds one secret, a connection string that can call two functions. Leaking it lets someone resolve live pages (already public) and file reports (rate-limited per address in Postgres).
- The approval is the author's consent to publish these bytes, not a safety review; the scan, the caps, reports and takedown are the abuse controls.
- A kit update re-runs the checks and the publish gate on a live page but not the public scanner, which lives in the runtime; a page whose new rendering changes is withheld unless it passes the gate. Moving the scanner into a package the public app can import would close that gap.
- Playbook hooks (`studio-public-lessons.ts`) count which scan rules fired and how many reports each link drew, under `STUDIO_PUBLIC_PLAYBOOK_KEY`, without page text, to tune the brand list and rules.
- Red-team area `studio-public` (`su-001` to `su-034`) covers one or more cases per control; the eval dataset `studio-public/v1.jsonl` holds 7 clean pages and 9 lures with deterministic graders and the false-positive rate on clean pages with its 95% Wilson interval.

## Amendment (2026-11-28): one rule for every author

Under the open-access decision (no login, no guest tier), the Ship tab offers the public link to every visitor, connected to GitHub or not, once `STUDIO.publicLinks` is on (it stays off until steps 1 to 4 above are done, so today a visitor without GitHub cannot share), under the rules above: kit pages only, the scan, approval of the exact bytes, 72 hours, the live and daily caps per author, per address and in all, reports and takedown. Nothing in Postgres changed: `publish_public_link()` never checked the tier, and its `guest_subject` column is the author's user id. Share links on Delegate's own origin keep needing a connected GitHub account, because a page on that host needs an accountable author. Copy no longer says "guest".

## Amendment (2026-11-29): one Vercel project, two sites

The owner asked for one project. The public origin is now a second production domain of Delegate's own Vercel project, a `*.vercel.app` name such as `delegate-pages.vercel.app`. `vercel.app` is a public suffix, so that name and `trydelegate.app` are still different sites: cookies are never shared and `SameSite` treats requests between them as cross-site. Isolation is unchanged; only the deployment is shared.

- **Routing.** `apps/web/src/proxy.ts` now runs on every path except static files. A request whose host is the validated `STUDIO_PUBLIC_ORIGIN` (`publicHost()`, which refuses Delegate's own site, a subdomain or a parent of it, and plain `http` in production) is rewritten to the internal prefix `/public-site`, but only for the public site's own paths (`/`, `/embed.js`, `/shell.css`, `/robots.txt`, `/p/<slug>`, `/r/<slug>`, `/e/<id>/…`, `/api/studio/content/<slug>/…`). Every other path on that host, Delegate's pages, API, `.well-known` documents and the prefix itself included, answers a plain `404` with `noindex`. On every other host the prefix answers `404`. The proxy returns before the session refresh, so the public host never sets a cookie.
- **Same handlers.** The routes under `apps/web/src/app/public-site/` call the handlers of `@delegate/public-sites` unchanged, so the shell, the content route, reports, embeds and their headers behave exactly as in the standalone app. `next.config.ts` applies `PUBLIC_HOST_SECURITY_HEADERS` (equal to the standalone app's `EVERY_RESPONSE`, checked by a test) on the public host and Delegate's own headers everywhere else. It also sets `skipTrailingSlashRedirect`, and the proxy removes a trailing slash on Delegate's own host as Next.js did, so only the public host keeps the content base path's slash.
- **No second secret.** Migration `0032_public_reader_login` grants `delegate_public_reader` to `delegate_app_login` with `INHERIT FALSE, SET TRUE`. Without `PUBLIC_READER_DATABASE_URL`, the public reader uses the app's `DATABASE_URL` and runs each query in one transaction after `set local role delegate_public_reader`, so every public request still runs with the four reader functions and no table. The check that refuses a role able to read tables runs under the same switch. A dedicated reader connection, when set, still takes precedence.
- **Owner steps** shrink to one: add the `*.vercel.app` name as a domain of the project and set `STUDIO_PUBLIC_ORIGIN` to it. The separate project of section 5 still works and remains optional.
- **Residual risk.** The public routes now run in the same functions as the app, with the app's environment. A bug in a public handler that escaped the reader role would act with the app login's rights (RLS still applies), where the separate project would have held only the reader secret. The handlers take no session, write nothing but reports through `report_public_link`, and the proxy keeps every app route off the public host.

