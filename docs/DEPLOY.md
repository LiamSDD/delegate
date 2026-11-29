# Deploy (Vercel + Neon, both free tiers)

1. **Neon**: create a project (region: AWS US East, to sit next to Vercel's `iad1`). On the dashboard, open **Connect**, turn **Connection pooling off**, copy the connection string. It logs in as the owner.
2. In this repo, run `sh scripts/neon-setup.sh` and paste that string at the hidden prompt. It runs every migration, sets a random password on `delegate_app_login`, checks that role cannot bypass row-level security, and writes `DATABASE_URL` (pooled, app login), `DELEGATE_SESSION_SECRET` and `NVIDIA_API_KEY` to `.env.vercel.local` (gitignored, mode 600), then opens it. In Vercel, paste the whole file into the first environment variable field; Vercel splits it into three.
3. **Vercel**: *Add New → Project*, import `delegate`, set **Root Directory** to `apps/web`, keep the detected Next.js and pnpm settings.
4. Add environment variables (Production): `DATABASE_URL`, `DELEGATE_SESSION_SECRET` from step 2, and `NVIDIA_API_KEY`. Deploy.

The owner connection string is only used in step 2; the app never sees it. Prompt files and `pnpm-workspace.yaml` are traced into the function bundle by `outputFileTracingIncludes` in `apps/web/next.config.ts`.

Limits on the free tier: a function runs at most 300 s. Longer missions are checkpointed in `run_events`; when the lease expires, the next visit to the run page resumes it from the last finished step (ADR 0007).

## Upgrading an existing deployment: this release

Run the new migrations before you deploy the code. From this repository, run `sh scripts/neon-migrate.sh` and paste the Neon owner connection string at the hidden prompt. It applies every migration the database does not have yet and leaves the app login password and the Vercel variables alone. Deploying first would serve code that expects tables the database does not have.

| Migration | What it adds |
|---|---|
| `0016_studio_code` | Studio code projects, their versions and builds, and the sandbox CPU ledger (`reserve_sandbox_cpu`, `settle_sandbox_cpu`) |
| `0017_studio_public` | Studio public links and abuse reports, with publish, report, takedown, restore and the link sweep |
| `0019_model_credentials` | Model keys sealed per row, role assignments, model settings and the monthly spend ledger (`record_model_spend`), all under FORCE row-level security; keys, roles and settings can be written only by owners and admins |
| `0025_model_effort` | An optional effort level (`low`, `medium`, `high`, `xhigh`, `max`) for each model in a role assignment, checked by a constraint |
| `0027_model_spend_run_owner` | `record_model_spend` refuses a run id that belongs to another workspace, and settles a run's total so far at every slice end, charging only what is new, so a run that waits for plan approval or hands off is charged for everything it spent |

| `0028_build_batches` | Build all: one batch of builds per approved plan, queued and settled per suggestion |
| `0029_studio_embeds` | Embeds pinned to one version and up to 10 sites, with `resolve_studio_embed` and `read_studio_embed_file` for the public reader |
| `0030_custom_agents` | Saved agents per workspace, with webhook and daily schedule triggers |
| `0031_oauth` | OAuth 2.1 clients, codes and audience-bound tokens for MCP and A2A |
| `0032_public_reader_login` | Lets the app login switch to `delegate_public_reader` (no inheritance), so the public host needs no second connection string |
| `0040_hosted_apps` | Hosted apps on Delegate's hosting account: caps, reports, claims, takedown; exempts hosted projects and their versions from the 90-day sweep; extends `delete_workspace_data` |

Run `neon-migrate.sh` only from the fully merged release. The migrator applies a migration only when it is newer than the last one the database has, so applying `0027` from a partial merge would make it skip any lower-numbered migration merged later.

New environment variables (Vercel → *Project → Settings → Environment Variables*, Production):

| Variable | Effect |
|---|---|
| `DELEGATE_ENCRYPTION_KEY` | Required to save model keys (Settings → Models); the same key also seals MCP connector secrets. 64 hex characters from `openssl rand -hex 32`. Without it, saving a key answers "Model keys cannot be saved because DELEGATE_ENCRYPTION_KEY is not set" and runs use the free models. Keep it stable: after a change, saved keys can no longer be opened, and runs that use them fail with "Add it again in Settings → Models". |
| `DELEGATE_STUDIO` | `0` is the kill switch: Studio is off everywhere, production included. `1` turns Studio on outside production only. Leave it unset to follow `apps/web/src/flags.ts`. |
| `DELEGATE_BYOK` | Development override: `1` turns on own model keys outside production. Production ignores it and follows the `MODELS.byok` flag in `apps/web/src/flags.ts`. |
| `DELEGATE_STUDIO_CODE_GUESTS` | Development override: `1` opens the Studio code tier to every visitor outside production. Production ignores it and follows the `CODE_TIER` flag in `apps/web/src/flags.ts`. |

**Owner step:** add `DELEGATE_ENCRYPTION_KEY` (required to save model keys), `DELEGATE_BYOK`, `DELEGATE_STUDIO` and `DELEGATE_STUDIO_CODE_GUESTS` to `.env.example` with the descriptions above. People who self-host or contribute start from a copy of that file; without `DELEGATE_ENCRYPTION_KEY` in it, their copy cannot save model keys.

## Public pages and embeds: the same project, a second address

Public links and embeds are served by this project on a second `*.vercel.app` domain, never on Delegate's own (ADR 0026, amendment of 2026-11-29). `vercel.app` is a public suffix, so the two addresses are different sites and share no cookies.

1. Vercel → *Project → Settings → Domains* → **Add** a free name such as `delegate-pages.vercel.app` (or `vercel domains add delegate-pages.vercel.app delegate`). It follows every production deployment.
2. Add the Production variable `STUDIO_PUBLIC_ORIGIN` = `https://delegate-pages.vercel.app` and redeploy. On that host the proxy serves only `/`, `/embed.js`, `/shell.css`, `/robots.txt`, `/p/…`, `/r/…`, `/e/…` and `/api/studio/content/…`; everything else answers 404.

No new secret: the public routes query as `delegate_public_reader` over the app's own `DATABASE_URL` (migration `0032_public_reader_login`). A dedicated `PUBLIC_READER_DATABASE_URL`, when set, takes precedence.

## One-click hosting: a dedicated hosting account

"Host your Project" (ADR 0033) puts a visitor's Studio project online at its own `https://dlg-<name>.vercel.app` with no account or sign-in on the visitor's side. Each hosted app is its own Vercel project on **Delegate's dedicated hosting account**: a separate Vercel account the owner creates once, used only for visitors' apps, never linked to a personal Vercel account or to the account that runs `trydelegate.app`. The token of that account is stored as an environment variable on the `delegate` project; only the token's account is separate.

1. Sign up for a new Vercel account for hosting only (Hobby is free), with its own email. Do not add it to any team that owns `trydelegate.app`.
2. While signed in to that hosting account, create a token at https://vercel.com/account/settings/tokens. Scope it to the hosting account (or its team), with no expiry or the longest you are comfortable rotating.
3. In this repository, run `sh scripts/set-hosting-token.sh`. It asks for the token and, optionally, the hosting team id, both at hidden prompts, and stores them as sensitive Production variables `DELEGATE_HOSTING_TOKEN` and `DELEGATE_HOSTING_TEAM_ID` on the `delegate` project (`--scope freshsumm-7743`). It never prints or logs them.
4. Redeploy production so the variables take effect.
5. Apply migration `0040_hosted_apps` with `sh scripts/neon-migrate.sh` before that redeploy.

Without `DELEGATE_HOSTING_TOKEN` the button stays visible and says plainly that hosting is not set up on this Delegate; nothing is deployed and visitors can still deploy to their own Vercel under Advanced. Claiming ("Claim on Vercel") also needs `DELEGATE_ENCRYPTION_KEY`, which seals each claim's callback secret.

Takedown: `node scripts/hosted-app-takedown.mjs takedown <app-id> "<reason>"` suspends an app and removes its production aliases (see the script header for the one-line SQL). The app id is in the app's report link, `https://trydelegate.app/hosted/<app-id>/report`.

## Ship-a-PR: Vercel Sandbox and the GitHub App

Ship-a-PR (ADR 0011) runs the Engineer in a Vercel Sandbox and opens pull requests through a GitHub App you own. Both are free; neither is needed for the other missions.

### Turn it on

1. In Vercel → *Project → Settings → Environment Variables* (Production), add `DELEGATE_SHIP_A_PR` = `1`. Without it `/api/ship` answers 503 and no sandbox time is spent.
2. Vercel Sandbox needs no key on Vercel: the function authenticates with its OIDC token. `DELEGATE_SANDBOX` defaults to `vercel` in production; leave it unset. Hobby includes 5 CPU-hours a month and sessions of at most 45 minutes; over the quota, sandboxes pause rather than bill. Each run uses a 2 vCPU sandbox for a few minutes.
3. Locally, `DELEGATE_SANDBOX=local` (the default outside production) runs commands in a temporary directory with a scrubbed environment. It is not an isolation boundary: use it only on repositories you trust. To use Vercel Sandbox from your machine, run `vercel link` and `vercel env pull` (writes a 12-hour `VERCEL_OIDC_TOKEN` to `.env.local`) and set `DELEGATE_SANDBOX=vercel`.

### Create the GitHub App (click by click)

1. GitHub → your avatar → **Settings** → **Developer settings** → **GitHub Apps** → **New GitHub App**.
2. **GitHub App name**: for example `delegate-ship-<you>`. The URL slug GitHub shows under the name is your `GITHUB_APP_SLUG`.
3. **Homepage URL**: your Vercel URL. Leave **Callback URL** empty unless you also use Connect GitHub.
4. **Webhook**: untick **Active**. Delegate never needs events.
5. **Repository permissions**: **Contents** → *Read and write*; **Pull requests** → *Read and write*; **Metadata** → *Read-only* (selected automatically). Leave everything else at *No access*: in particular no **Workflows** permission, so the App can never change CI even if a diff tried to.
6. **Where can this GitHub App be installed?** → *Only on this account*. Click **Create GitHub App**.
7. On the App page, copy the **App ID** (a number): that is `GITHUB_APP_ID`.
8. Scroll to **Private keys** → **Generate a private key**. A `.pem` file downloads. Keep it out of the repository.
9. Left menu → **Install App** → **Install** on your account → choose **Only select repositories** and pick the repositories Delegate may open pull requests on. Every other repository gets a patch and a test report instead.

### Paste the key into Vercel

1. Vercel → *Project → Settings → Environment Variables* → **Add New**.
2. `GITHUB_APP_ID` = the App ID; `GITHUB_APP_SLUG` = the slug.
3. `GITHUB_APP_PRIVATE_KEY`: open the `.pem` file and paste the whole content, including the `-----BEGIN` and `-----END` lines, into the value field (multi-line values are fine). If your tooling needs one line, replace newlines with literal `\n` (`awk 'NF {printf "%s\\n", $0}' key.pem`); Delegate accepts both. Mark it **Sensitive**.
4. Redeploy. `/settings` shows "GitHub App configured" and an install link.

### Who gets real pull requests

- A pull request needs: an installation that covers the repository, the repository's tests passing after the change, and your approval of the exact diff on the run page (a 10-minute wait without a decision counts as a rejection).
- Visitors get pull requests only on repositories covered by an installation they connected to their own workspace (Connect GitHub). Pasting someone else's repository URL produces a patch.
- `DELEGATE_OWNER_MODE=1` (development only; ignored when `NODE_ENV=production`) lets your own App installation be used directly, from your own machine.
- The installation token is minted per run for the single input repository with only `contents` and `pull_requests` write, is never logged or stored, and never enters the sandbox: the server builds the commit through the GitHub API.
## Platform connections (optional)

These turn on `/settings/connections` features (ADR 0014). Add them in Vercel → Project → Settings → Environment Variables (Production), then redeploy.

| Variable | What it enables | How to get it |
|---|---|---|
| `DELEGATE_ENCRYPTION_KEY` | Storing MCP connector secrets (bearer tokens, API-key headers) and model keys, AES-256-GCM at rest | `openssl rand -hex 32` (64 hex characters). Keep it stable: rotating it makes stored connector secrets and model keys unreadable, and they must be added again. |
| `GITHUB_APP_CLIENT_ID` | "Connect GitHub" | GitHub → Settings → Developer settings → GitHub Apps → your app → *Client ID* |
| `GITHUB_APP_CLIENT_SECRET` | "Connect GitHub" | Same page → *Generate a new client secret* |
| `GITHUB_APP_SLUG` | The "Install on repositories" link | The last part of `https://github.com/apps/<slug>` |

GitHub App settings for the connect flow:

- **Callback URL:** `https://<host>/api/github/callback` (add the preview host too if you test previews).
- **Setup URL (optional):** `https://<host>/api/github/setup`, with **Redirect on update** checked, so changing the repository selection on GitHub re-syncs it in Delegate.
- **Request user authorization (OAuth) during installation:** either setting works. If on, GitHub returns to the callback with the installation; if off, the setup URL sends the user through authorization once, so Delegate can verify the installation with `GET /user/installations`.
- **Webhook:** not needed for connecting. Installation tokens and pull requests belong to Ship-a-PR, which uses the same App.

Delegate never stores the GitHub user access token; it only uses it during the callback request.

The MCP endpoint (`/api/mcp`) needs no extra variables: it is stateless Streamable HTTP, so it works on serverless functions, and `wait_for_run` long-polls for at most 120 s, inside the 300 s function limit.

## Studio takedown

A Studio share link (`/s/<slug>`) is taken down with one database call. A takedown suspends the link, denies the author's GitHub account so it cannot publish again from any workspace, and suspends that account's other live links; restore undoes a wrong suspension. The CDN drops a page within 60 seconds.

```bash
DATABASE_URL_UNPOOLED=... node scripts/studio-takedown.mjs <slug> "<reason>"            # add --keep-author to suspend this link only
DATABASE_URL_UNPOOLED=... node scripts/studio-takedown.mjs --restore <slug>             # add --allow-author to lift the denial
```

Or in the Neon console, as the owner:

```sql
SET ROLE delegate_definer; SELECT takedown_studio_publication('<slug>', '<reason>', true); RESET ROLE;
SET ROLE delegate_definer; SELECT restore_studio_publication('<slug>', false); RESET ROLE;
```
