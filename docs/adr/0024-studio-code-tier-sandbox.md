# ADR 0024: Studio code tier in Vercel Sandbox

- Status: Accepted
- Date: 2026-11-26
- Builds on: ADR 0011 (Ship-a-PR sandbox), ADR 0017 amendment (code tier); experimental, `STUDIO.codeTier` stays off

## Context

The ADR 0017 amendment restores the code tier: a model writes a real Vite and React (or Next.js) project from a vetted template, and the project is proven by installing, type-checking, building and testing it. Generated code must never run in a Delegate function, the free plan must stay free, and a guest must not be able to spend the month's sandbox time. This ADR records the Vercel Sandbox facts the implementation relies on, the template build rules, and how CPU is metered.

## Facts relied on

Checked on 2026-11-26 against the installed SDK and the current documentation.

| Fact | Source | Verified how |
|---|---|---|
| SDK `@vercel/sandbox` 4.1.0 (the monorepo catalog version) | `pnpm-workspace.yaml`, `node_modules/.pnpm/@vercel+sandbox@4.1.0` | type definitions read |
| `Sandbox.create({ ports })` exposes up to 15 ports; `sandbox.domain(port)` returns the public `https://…vercel.run` URL of a port and throws for a port that was not exposed | `dist/sandbox.d.ts` (`ports?: number[]`, `domain(p: number): string`) | type definitions read; not exercised live |
| Network policies: `allow-all`, `deny-all` (blocks everything including DNS) and user-defined allow lists with `subnets.deny`; a policy can be replaced on a running session with `sandbox.update({ networkPolicy })` | https://vercel.com/docs/sandbox/concepts/firewall | documentation read; `deny-all` passes the SDK's `NetworkPolicy` type |
| Hobby includes 5 hours of Active CPU, 420 GB-hours of memory and 5,000 creations a month; creation pauses (no charge) when the allowance is used; 10 concurrent sandboxes; 45-minute maximum session | https://vercel.com/docs/sandbox/pricing | documentation read |
| Active CPU counts CPU time across the sandbox's vCPUs and excludes time waiting on I/O; 2 vCPUs is the default | same page | documentation read |
| Downloads into the sandbox (npm packages) are free; traffic to and from an exposed port is billed data transfer | same page | documentation read |

Not verified, and therefore not relied on until a live run: that `sh -c "nohup … &"` keeps a server process alive after `runCommand` returns on Vercel (the local provider kills it by design), the exact host suffix of `domain()` (needed before any `frame-src` change), how long `npm ci` takes on a cold sandbox, and the real Active CPU of one job.

## Decision

### Sandbox provider (shared files, additive)

- `SandboxProvider.create({ ports })` passes ports at creation; `Sandbox.previewUrl(port)` is `domain(port)` on Vercel and `http://localhost:<port>` locally.
- A third network phase, `offline`, is `deny-all` on Vercel and recorded (not enforced) by the local provider. Ship-a-PR's `setup` and `work` policies, limits and tags are unchanged.

### One job, in order

The runner (`packages/runtime/src/studio-code/runner.ts`) creates one sandbox per job and keeps it for the job's fix rounds:

1. Write the vetted template (its `package.json` and committed `package-lock.json`, read from `templates/studio/<id>/` and checked against `lockfileSha256` on load) and then only the version's files whose paths are writable (`isWritableCodePath`) and whose hash matches their content. A file a model produced for `package.json`, a lockfile or a config is never written.
2. Network `work` (package registries only, private subnets denied) for `npm ci --ignore-scripts --no-audit --no-fund --prefer-offline` from the lockfile.
3. Network `offline` (`deny-all`) for type-check, build and test. Every command runs with Delegate's fixed `COMMAND_ENV`; no Delegate secret is ever set in the sandbox.
4. The job is killed at `SANDBOX_CPU.jobWallClockMs` (120 s) across all its rounds; later steps report `timedOut`.
5. A static build is copied out only if it passes the build guard (below); a server build is started only for owner and connected workspaces and only if every check passed.

Fix rounds reuse the same sandbox and the installed `node_modules`; they rewrite only the files the diagnostics name (at most 20 per round, 3 rounds) and pass the diagnostics to the model as quoted data.

### CPU metering

- One reservation of `SANDBOX_CPU.jobReserveMs` (240,000 ms) per job, taken before a sandbox is created; a refusal ends the step with the meter's refusal and its copy, and no sandbox is created. The reservation is settled once, at the end of the run, with the sum of the job's reports.
- A report charges `cpuMsCharged(wallClock) = wall clock × 2 vCPUs`, capped at the job's wall clock limit, so a job never charges more than its reservation. This is an upper bound of Active CPU (which excludes I/O waits) until the SDK reports active CPU per command.
- Postgres (migration 0016, `reserve_sandbox_cpu`) applies the rules in one transaction under one advisory lock: the Studio share of 3 hours a month (2 hours stay for Ship-a-PR), 3 hours for the owner workspace, 20 minutes a month for a connected workspace, 4 minutes a day per guest (counted by subject and by workspace), 16 minutes a day for all guests, and no guest jobs once half of the Studio share is used. The tier is read from the workspace, not from the caller; a mismatch is refused as `tier`.
- An idle server preview is not metered by wall clock (it would cost 30 CPU-minutes per 15-minute preview); its real Active CPU is near zero but unmeasured. Risk recorded below.

### Templates

- `templates/studio/vite-react` (Vite 8.3.8, React 19.3.1, TypeScript 6.0.3, Vitest 5.1.1) and `templates/studio/next-app` (Next.js 16.4.6). Every dependency is on `CODE_DEPENDENCY_ALLOWLIST` and pinned exactly in `package.json`, `template.json` and the lockfile; the loader refuses a lifecycle script, a dependency the lockfile adds or a lockfile whose hash differs.
- Both lockfiles were generated with `npm install --package-lock-only --ignore-scripts` and verified on 2026-11-26 by `npm ci --ignore-scripts` followed by type-check, build and test, all exit 0 (macOS arm64; the lockfiles include the `linux-x64-gnu` bindings of Rolldown, Lightning CSS, Next SWC and sharp, which install as optional packages without scripts; `fsevents` is the only package with an install script and is skipped).
- Vite build rules, enforced by the template config and checked again by the build guard: one classic script (`format: "iife"`, `<script defer>`, no `type="module"`, no `crossorigin`, `modulePreload: false`) and one stylesheet, under `assets/` with lower-case names and hex hashes (`hashCharacters: "hex"`), `base: "./"`, no inline script, style or event handler, system fonts and inline SVG only. A module script with `crossorigin` cannot load in the opaque-origin preview frame without a CORS header, which the preview never sends.
- Tests run in Node without a DOM (no testing library is on the allow-list); components are tested with `react-dom/server`.

### Models

One planner call per run and one worker call per file, through the roles of the chain. The failure ladder is code: one repair turn, then the same call on the other role's chain (the planner chain leads with a different model than the worker chain), then the template's file or a code default with `source: "default"`. A model-chosen path or file passes the writable-path check and a source guard (imports only of the template's packages or relative files; no `process`, `import.meta.env`, `eval`, `new Function`, `document.cookie` or `dangerouslySetInnerHTML`) before it can reach the sandbox; the guard is a filter, the offline network phase and the sandbox are the controls.

## Consequences

- The kit stays the default and the fallback: every refusal and failure offers the kit build with `STUDIO_CODE_COPY.fallbackToKit`, and nothing is charged when no sandbox ran.
- A version is committed only after a sandbox ran: `verified` when every check passed, `partial` with the files of the last round that built, `failed` when no round built. Open diagnostics are shown with file and line.
- Code projects are never hosted publicly; a server preview is a temporary sandbox URL for connected and owner workspaces only, opened in a new tab, never framed (framing needs a verified host suffix and a `frame-src` change through the change protocol).

## Risks and follow-ups

- Measure one live job's CPU and duration before the flag flips and tighten `SANDBOX_CPU` (the free 5 hours are shared with Ship-a-PR).
- Verify that a background server survives `runCommand` on Vercel; if not, use the SDK's detached command mode in a later change.
- The structured-call exclusion of a named model (ADR 0020 or the generation workstream) would make the second rung "the next model of the same chain"; until then it is the other role's chain.

## Amendment (2026-11-28): open access

The owner decided that Delegate has no login and no guest tier: every visitor may use the code tier. `CODE_TIER.guests` is on, server templates are open to every tier, and refusals read as "busy" instead of naming a tier. The CPU rules above are unchanged and still enforced in `reserve_sandbox_cpu()`. `STUDIO.fullStack` stays off until it is reviewed for anonymous server previews.

Ruling after review (2026-11-28): server previews stay with connected and owner workspaces (`CODE_PREVIEW_KINDS.guest` is `["static"]`). A server preview is a bare public sandbox URL serving model-written server code for up to 30 minutes, with no scan, no approval of exact bytes, no report path, no takedown and no identity, and an abuse suspension of the sandbox account would also stop Ship-a-PR. A visitor without GitHub still gets the server template built, type-checked and tested, and the run says "Download it to run it yourself" without naming a tier. Opening server previews to everyone needs one of: Delegate's own preview proxy behind the 15-minute capability token bound to the author's session, or the public-link scan plus the author's approval before the URL is shown.

Code builds also take `code.build.workspace.hour` (2 an hour without GitHub, 6 with it) and `code.build.ip.day` (4 a day per address) plus the per-address run limiter before any model call, outside the owner workspace, so a script that drops its cookie cannot multiply its allowance.
