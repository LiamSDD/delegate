# ADR 0033: One-click hosted apps on a dedicated Delegate hosting account

- Status: Accepted
- Date: 2026-11-29
- Builds on: ADR 0003 ($0 and keyless by default), ADR 0026 (public pages, scanner and takedown), the project deploys of migration 0036 (visitor-owned Vercel deploys)

## Context

Visitors build Studio projects without an account. Until now a project could only go online for good on the visitor's own Vercel account (Deploy tab, migration 0036), which means creating a Vercel account and pasting a token: a wall most visitors never climb. The owner decided that one click on **Host your Project** must put the project online at a permanent `https://<name>.vercel.app`, with nothing else to do, hosted with no expiry and redeployed on every new approved version.

## Decision

**Where apps run.** Each hosted app is its own Vercel project on **Delegate's dedicated hosting account**: a separate Vercel account the owner creates once and uses only for visitors' apps. It is never linked to a personal Vercel account or to the account and project that serve `trydelegate.app`. Its token lives in the `delegate` project's environment as `DELEGATE_HOSTING_TOKEN` (and `DELEGATE_HOSTING_TEAM_ID` for a team), set with `scripts/set-hosting-token.sh`; only the token's account is separate. Every call goes through the existing Vercel REST client (`packages/runtime/src/hosting/vercel-api.ts`) behind the host allowlist and the pinned fetcher, with the hosting token instead of a visitor token. Without the token, the button stays and answers `hosting_not_set_up` with plain words; nothing is faked.

**Isolation.** One Vercel project per app gives one origin per app, and `vercel.app` is on the public suffix list, so apps share no cookies or storage with each other or with `trydelegate.app`. No hosted app ever runs under a Delegate domain.

**What can be hosted.** Only what builds to static files that Delegate holds byte for byte before deploying: kit projects (compiled by `@delegate/studio-kit`) and code projects whose template deploys as `static` (Vite). Server templates (Next.js, Node APIs) build on Vercel from source, so their HTML cannot be scanned or badged before it goes live; for them the button explains this and the own-Vercel deploy stays under Advanced.

**One click.** `POST /api/studio/hosting/<tier>/<id>/host`, in order:

1. Load the head version; it must be approved (`checked` for kit, `verified` for code). Collect the exact served files with the embed collector, which checks every file against the stored hashes.
2. Scan those files with `scanHostedFiles`, the public scanner of ADR 0026 extended to the media types a static site needs (images, fonts, manifest). Credential, payment and identity fields, brand impersonation, remote scripts, styles and media from outside the bundle, inline scripts, inline handlers, script-bearing SVG and form actions that leave the page all block. There is no Data API with app-auth endpoints in this release, so a password field always blocks. Any verdict other than `publish` stops here, before any Vercel call.
3. Reserve the app in `host_studio_app` (caps below), named `dlg-<slugified project name>`; on a name clash in Delegate or on the hosting account, retry with a 4-character suffix. Create the Vercel project, attach `<name>.vercel.app` explicitly (if Vercel says the address is taken, delete that project and retry with a suffix), so the stored URL is exactly `https://<name>.vercel.app`.
4. Set the project's env vars from `defaultProjectEnv()`, upload every file by SHA-1, create a production deployment and poll it to `READY` for up to 45 seconds; the panel keeps polling after that.
5. Store project, version, Vercel project id, URL, status, created time, last deploy and the hashed address in `hosted_apps`, and every deploy in `hosted_app_deploys`.

**Headers.** A generated `vercel.json` (any `vercel.json` in the build is replaced) sets `Content-Security-Policy` with `default-src 'self'`, `script-src 'self'`, `style-src 'self'`, `img-src 'self' data:`, `connect-src 'self'` plus Delegate's own origin (from `VERCEL_PROJECT_PRODUCTION_URL`, for the Data API, auth and the AI gateway), `form-action 'self'`, `base-uri 'self'`, `object-src 'none'` and `frame-ancestors 'self'`; `Referrer-Policy: strict-origin-when-cross-origin`; `X-Content-Type-Options: nosniff`; and a closed `Permissions-Policy`. `X-Robots-Tag` is not set: hosted apps may be indexed.

**Badge.** Every HTML page gets a small "Made with Delegate · Report" pill fixed to the bottom-right corner, styled from `/_delegate/badge.css` (so the CSP needs no inline style). Report links to `https://trydelegate.app/hosted/<app-id>/report`.

**Auto-redeploy.** After every Studio run, the same hook that runs the visitor-owned auto-deploy calls `autoRedeployHosted`: if the project is hosted and live, and its new head version is approved and not yet live, it rescans and redeploys. A unique index on `(app_id, version_id)` for automatic deploys makes it one-shot per version. A blocked scan is recorded as a `blocked` deploy, and the thread shows every automatic result.

**Lifetime.** Hosted apps never expire. Hosting sets the Studio project's `expires_at` to null, `run_retention_sweep` skips any kit project with an unclaimed hosted app, and `purge_expired_demo_runs` keeps every run that produced a version of an unclaimed hosted project (and its ancestors), so the project and all its versions survive the 90-day sweep. Unhosting deletes the Vercel project and puts the Studio project back on a fresh 90-day retention. "Delete my data" deletes each hosted app's Vercel project first and then the rows (`delete_workspace_data` now counts and deletes `hosted_apps`, with deploys and reports by cascade); if Vercel refuses, nothing is deleted and the visitor is told to retry. Deleting one Studio project deletes its Vercel project the same way.

**Claim.** "Claim on Vercel" moves an app to a Vercel account the visitor owns, only if they want to. On demand, for a cookie session of the project's own workspace only, Delegate generates a 32-byte callback secret, seals it with SecretBox (`hosted-claim:<app-id>` context) and stores only the sealed secret and `claim_issued_at`; then it calls `POST /projects/{id}/transfer-request` with `callbackUrl` = `/api/hooks/hosting/transfer?app=<id>` and that secret, and returns the claim URL `https://vercel.com/claim-deployment?code=<code>&returnUrl=<studio project URL>` once. The code and the URL are never stored or logged. The callback is accepted only with a valid HMAC-SHA256 of the raw body in `x-vercel-signature` (hex, optionally `sha256=`); a valid one marks the app `claimed` with its time. Vercel's docs name the algorithm but not the header, so the panel also reconciles: while a claim issued in the last 25 hours is open, a 404 for the project on the hosting account marks the app claimed too. A claimed app is no longer redeployed or counted against caps; the panel says "Moved to your Vercel account" and offers the existing Connect Vercel flow, which finds the project by its id or name.

**Caps.** From Vercel's Hobby limits on 2026-11-29 ([limits](https://vercel.com/docs/limits), [Hobby plan](https://vercel.com/docs/plans/hobby), [fair use](https://vercel.com/docs/limits/fair-use-guidelines)):

| Hobby limit | Value | Delegate cap |
|---|---|---|
| Projects | 200 | 180 unclaimed hosted apps in all; 5 per hashed address; 3 per workspace |
| Deployments created per day | 100 (`api-deployments-free-per-day`) | 90 deploys a day in all; 15 per hashed address; 10 per workspace |
| Builds per hour | 100 (static files are not a build) | none needed: hosted apps upload static files only |
| Concurrent builds | 1 | none needed: static deployments do not build |
| Build time per deployment | 45 minutes | not used |
| Static file upload | 100 MB, 15,000 files | 8 MB and 400 files per deploy (`DEPLOY_LIMITS`) |
| Domains per project | 50 | 3 custom domains per app plus its `vercel.app` address |
| Fast Data Transfer | 100 GB a month | not capped per app (see risks) |
| CDN requests | 1,000,000 a month | not capped per app (see risks) |
| Env var and domain API calls | 120 and 100 a minute | far below at these caps |

App caps count rows; deploy caps for an address and for all visitors use `take_studio_quota` counters, which survive a visitor deleting their data, and the workspace cap counts that workspace's deploys of the last 24 hours. A refusal names the cap that was hit and when it resets; nothing waits or pretends to queue.

**Abuse.** Reports from three distinct reporters (hashed per app and address; five reports per reporter a day) suspend the app: the definer function marks it `suspended` and the endpoint removes every domain from its Vercel project through the API, which takes the production address offline (new projects get Vercel's default Standard Protection, which keeps the generated per-deployment URLs behind Vercel sign-in). A suspended app is not redeployed, cannot be unhosted by its author, and the same project, author or address cannot host again. The owner uses `scripts/hosted-app-takedown.mjs takedown|restore`, or the one-line SQL in its header. The scanner reruns on every redeploy.

## Risks

- **Hobby fair use.** Vercel's Hobby plan is for personal, non-commercial use, and hosting many people's apps on one account is at the edge of what it was made for. Vercel may contact the owner, pause the account or ask for an upgrade. The owner should read the fair-use guidelines and move the hosting account to Pro if hosted apps become popular.
- **Account-level suspension.** One abusive app can get the whole hosting account suspended, taking every hosted app offline at once. That is why the hosting account must be dedicated and never the account behind `trydelegate.app`: a suspension there must not touch Delegate itself.
- **Shared bandwidth.** The 100 GB of Fast Data Transfer and the 1 M CDN requests a month are shared by all hosted apps; on Hobby, going over pauses the features for up to 30 days. Static Studio sites are small, but one popular app can use the month. Delegate does not meter per-app traffic in this release.
- **Abuse that the scanner misses.** The scanner is rule-based; a determined phisher can find wording it does not catch. Reports, the address-level block and the owner takedown are the backstop.
- **Callback header.** If Vercel signs the transfer callback in a header other than `x-vercel-signature`, the signed path fails closed and the reconcile path above still marks the claim.

## Consequences

- Visitors get a permanent public address with one click and no account. The own-Vercel path stays under Advanced for server apps and for visitors who want their own account.
- The owner carries a new operational duty: watch the hosting account's usage page and act on reports.
- `0040_hosted_apps` adds three tables with forced RLS and replaces `delete_workspace_data`, `run_retention_sweep` and `purge_expired_demo_runs`.
- Kill switch: `STUDIO.hostedApps` in `apps/web/src/flags.ts`, or removing `DELEGATE_HOSTING_TOKEN`.
