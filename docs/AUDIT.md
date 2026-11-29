# Audit, 2026-11-29

Six parallel audits (repo-wide fake sweep, Studio, data and hosting, agents and workflows, platform and reliability, a crawl of every route in the running app). The sweep found no TODO, FIXME, lorem or coming-soon text in 1,326 source files and no dead internal links; the items below are the real problems. Numbers are referenced by the plan and by commits. H/M/L is severity, S/M/L effort.

## Placeholders and fakes

- **7** (L/S) Docs footer shows a stale, hard-coded milestone and version: 'v0.0.0 · M5 Engineering missions'.
- **8** (L/S) Leftover pre-launch scaffolding: always-true readiness gates, unreachable 'not built yet' screens and unused placeholder components.
- **54** (M/M) Agent "Checks" (evals) are saved but never run.
- **56** (M/S) "From other agents (A2A)" trigger switch is not enforced.
- **106** (L/S) The sidebar footer shows 'v0.0.0' on every page.

## Bugs and broken flows

- **1** (H/M) Code-tier versions are marked 'verified · checks passed' even when files are code-written stubs (always-true tests, null components).
- **2** (M/S) CSP blocks the main layout's inline theme and sidebar script on every page, so saved theme and sidebar state are lost on reload.
- **6** (L/S) Saved agents created through the API can be given Studio or Ship-a-PR mission tools that always fail after the visitor approves them.
- **11** (H/M) Code projects never appear on the Projects page or in the sidebar's Recent list.
- **12** (H/M) One Vite and React writer prompt is used for all six code templates.
- **13** (H/M) The source guard forbids process.env and Node built-ins on every template, contradicting the integration instructions and crippling node-cli.
- **14** (H/M) The first home example builds a page that claims features it does not have.
- **15** (M/M) The thread shows internal version labels as the user's words; Edit and ↑ resend them, and the original prompt is never shown.
- **16** (H/M) Change runs drop the product brief: tone becomes 'plain', audience goes empty, and the content facts are gone.
- **17** (M/S) 'Checked in your browser' never reports: the workbench drops the preview's probe.
- **25** (M/S) Project instructions say they apply to every build, but code-tier builds never receive them.
- **33** (H/M) Data API refuses browser calls and reset links from hosted apps, own-Vercel deploys and custom domains.
- **34** (H/S) Generated apps silently keep data in memory in production when the data key is missing.
- **35** (M/S) The workflow 'Database change' trigger is not reliably connected to writes from generated apps.
- **45** (L/M) Hosted apps can't be rolled back, and the redeploy button names the wrong version.
- **48** (L/S) Revoking a data key leaves the revoked key saved for builds and deploys.
- **50** (L/S) Storage promises 5 MB per file, but uploads over 4.5 MB fail on Vercel with an unexplained error.
- **51** (H/M) Agents only see the latest message: no conversation history in any channel.
- **52** (H/S) Website knowledge breaks after a restart or on another serverless instance (in-memory assistant store).
- **53** (H/M) Grounding guard deletes computed numbers and corrupts JSON task output.
- **65** (L/S) GoHighLevel setup tells users to use an action that is switched off.
- **67** (L/S) /agents/<agentId> returns 404 for saved agents while /agents/<agentId>/workflows works.
- **72** (H/S) CSP blocks the head init script: saved theme and collapsed sidebar are forgotten on every page load.
- **73** (H/S) 'New run' command and 12 'Start a run' CTAs land on the app builder, which has no mission box.
- **74** (H/M) Cookieless GET requests mint new browser workspaces; one first visit creates several orphaned workspaces.
- **76** (M/S) Two plan auto-approval switches are ORed, so Settings says 'Ask every time' while plans are auto-approved.
- **92** (H/S) CSP blocks the theme and sidebar script on every page, so the saved theme and collapsed sidebar reset on each load.
- **94** (M/M) Studio runs have no name anywhere: 'unknown target' heading, bare IDs in Runs, Control and Compare.
- **95** (M/S) A stopped run keeps a step marked 'Running' with an ever-growing timer, and the Runs list calls it 'Failed'.
- **96** (M/S) Every 'New run' button sends users to the app-builder prompt instead of the goal box.
- **97** (M/S) A restored version is badged 'Built without a model' and told the free models were unavailable.
- **100** (L/S) Fork is offered on Studio runs, but the server always refuses it.
- **101** (L/S) Model picker says keyless local providers 'need a key' and shows 'Any Any OpenAI-compatible server model id…'.
- **102** (L/S) The embed of a private agent says the assistant is 'offline', 'deleted' or the 'server restarted'.
- **104** (L/S) /agents/<agentId> is a 404, although /agents/<agentId>/edit, /workflows and /tasks work for the same ID.

## Works, but below best in class

- **4** (L/S) Trace view 'Fork from here' button is permanently disabled although the fork backend accepts a step ID.
- **5** (L/S) GoHighLevel integration card points to a switched-off action and to a doc that is not on the docs site.
- **19** (M/M) The Code tab in kit projects is a hash table: no file contents, search or viewer.
- **20** (M/M) Direct Edit covers only text slots, so a form's recipient e-mail, links, icons and blocks cannot be set without a model.
- **22** (M/M) Restores and direct edits count against a 20-version cap, and there is no one-click undo.
- **23** (M/M) The preview does not change during a build (4.5 min of scaffold on free models).
- **24** (M/S) Kit projects show Users, Storage, Integrations and Database panels the generated static site can never use.
- **29** (M/S) STUDIO.fullStack is on although its stated gate, a live sandbox run, was never recorded.
- **30** (L/S) Ship shows a GitHub-gated 'Share link' beside the keyless 'Public link'.
- **36** (H/M) A deployed app's database, users and files are deleted 90 days after the project was created, with no warning.
- **37** (M/S) Public read on an owned-rows table shows every user's rows to anonymous visitors, while signed-in users see only their own.
- **38** (M/M) The only Data API key gives full read, write and delete access, and the UI never says to keep it on the server.
- **39** (M/M) App-user sign-in rate limits are per IP, but apps call them from their own server, so all users share one quota.
- **41** (M/M) The full-stack template uses GitHub sign-in and its own Neon database instead of Delegate's users and Data API.
- **42** (M/S) One-click hosted static apps receive every project secret and hand them over on claim.
- **47** (L/S) 'Unpublish all links' leaves the hosted app and its custom domains online.
- **49** (L/M) Reference columns are edited as raw UUIDs, with no relationship view or safe query tool.
- **55** (M/S) Agent daily schedule can fire about 24 h late (only the cron or traffic triggers it).
- **58** (M/M) Runs history has no filters, pagination or live status, and labels agent and Studio runs by id.
- **61** (M/S) A2A, MCP OAuth and agent triggers are on in code while PROGRESS says they wait for review.
- **62** (L/S) Public embed traffic shares one hourly bucket with webhooks, schedules and workflow agent steps.
- **63** (L/M) Workflow branches merge on first arrival and run one after another.
- **64** (L/S) Outbound webhook retries only happen when the workspace has traffic.
- **66** (L/S) GitHub App setup instructions disagree with each other and are shown to every visitor.
- **68** (L/M) Only the first website source is ever indexed.
- **69** (L/S) Memory recall returns the 12 newest facts, not the relevant ones.
- **75** (H/S) Studio Chat and Plan (AI endpoints) have only a per-session in-memory limit, bypassed by dropping the cookie.
- **77** (M/M) Project list fetched twice on every navigation, polled every 15 s, and served by an N+1 query.
- **78** (M/M) Home route ships about 1.9 MB of JS (573 KB gzipped) because client components import the runtime barrel.
- **81** (M/M) The sidebar 'Search' opens a static list of 11 commands: no project, run or settings search.
- **82** (M/M) Docs describe the old home page and have no guide for building an app, BYOK, skills or hosting.
- **83** (L/S) One-click destructive settings actions with no confirmation or undo.
- **84** (L/S) Settings fetch helpers are duplicated, show raw 'Failed to fetch', skip zod, and leave unhandled rejections.
- **85** (L/S) Operator-only GitHub App setup and deployment flags are shown to every visitor on Settings Overview.
- **87** (L/S) API tokens never expire and have no scope choice.
- **88** (L/S) Models page does not say when key saving is unavailable until after submit.
- **89** (L/S) In-memory rate limiters never evict keys, and they reset per serverless instance.
- **90** (L/S) Unknown /api paths return the HTML 404 page instead of a JSON error.
- **91** (L/S) The workspace name setting has no visible effect.
- **93** (H/M) Studio limits every no-login workspace to 3 projects and 20 versions, shows them as bare counters, and raises them only after connecting GitHub.
- **98** (M/M) Model status page is permanently 'No checks yet' on the default local database, but promises checks after missions.
- **99** (M/S) 'Host your Project' is a live primary button when hosting is not set up, and one click deploys permanently with no confirm step.
- **103** (L/S) The Ship panel uses HTTP 503 to mean 'feature off', so opening it logs four console errors.
- **105** (L/S) Evals header 'Results built at' shows the request time, not when results were built.

## Missing for a top AI builder

- **3** (M/M) Full-stack template is switched on and auto-selected but has never run in a real sandbox; SPEC still says it is off.
- **9** (H/M) The code and fullstack tiers cannot be reached from the home prompt or the kit workbench.
- **10** (H/L) A code project's page is a stub: no chat, preview, file view, download or version history.
- **18** (M/M) Preview runtime errors get a dismissible banner only: no console panel and no 'fix this' path.
- **21** (M/L) No images in the kit: a logo or photo cannot go on a site, and screenshot-to-app is only a text description.
- **26** (L/M) No templates gallery, though the API already accepts an archetype.
- **27** (M/M) No persistent per-project knowledge: attachments and facts last for one request.
- **28** (M/L) No way to edit code by hand and sync it with the AI.
- **31** (L/S) No prompt enhancement before building.
- **32** (H/L) Database, Users and Storage tabs appear on every project, but kit sites and static apps cannot use them.
- **40** (M/M) Anyone can create accounts in any project's app: no signup controls and no email verification.
- **43** (M/L) Generated backends can't have cron or background jobs.
- **44** (M/M) No SEO basics in generated sites and no SEO checks before publishing.
- **46** (L/M) Page views are counted only for share and public links, not hosted apps, embeds or deploys.
- **57** (M/M) Workflow runs cannot be cancelled or re-run; turning a workflow off does not stop running ones.
- **59** (M/L) MCP connectors cannot use OAuth, and agents have few built-in tools.
- **60** (M/L) Studio and GitHub: one-way PR export only (no repo creation, pull, sync or lasting branch).
- **70** (L/M) Workflows and tasks are missing from the public API, SDK, MCP and OpenAPI.
- **71** (L/M) Inbound workflow webhooks cannot verify sender signatures.
- **79** (M/L) No collaboration or multi-device use: roles exist only in the DB, and a workspace is bound to one browser cookie.
- **80** (M/M) Usage is not metered per project or per model; free-model chat usage is not recorded at all.
- **86** (L/M) No in-app notifications for approvals or finished builds.
## Plan

1. **Wave 1, fix what is broken or fake (parallel, one owner per area):** platform and reliability (CSP, workspace minting, limits, New run, list fetching, bundle, settings, search), agents and runs (history, persistent knowledge, grounding, checks, cancel and re-run, filters, naming, fork), Studio kit (real requests in the thread, brief kept on changes, browser checks, console panel with fix, code viewer with search and download, wider direct edits, undo, live preview during builds, panels only where usable, SEO basics), data and hosting (Data API for hosted apps, no silent in-memory data, triggers, row privacy, key scope, signup controls, secrets, rollbacks, uploads, Host gating), code tier (honest verified status, reachable from Studio, a real project page, per-template prompts).
2. **Wave 2, new features ranked by impact:** templates gallery with one-click remix, per-project knowledge, images and screenshot-to-app, security and SEO scan before publish with one-click fixes, analytics for every published surface, usage per project and model, invite links and multi-device access without accounts, then GitHub repository creation and sync.
3. **Wave 3:** run every main journey on the running app, re-run the fake sweep, gate, deploy, verify live.

## Rulings on conflicts with owner decisions

- **Sign-up and Google log-in are not added.** The owner decided Delegate has no login system (2026-11-28). Collaboration and multi-device use come from signed invite and device links instead.
- **No billing.** Delegate stays $0 to run; the usage page reports what was used per project and model, with no prices.
- **Payments and e-mail for generated apps use the builder's own keys** (Stripe test or live keys, an SMTP or Resend key), stored server-side per project; nothing is paid for by Delegate.
- **Limits stay server-side and generous**; counters are shown only near a limit.
- **Custom domains and hosting need the owner's hosting token**; without it the Host controls explain what is missing instead of failing.
