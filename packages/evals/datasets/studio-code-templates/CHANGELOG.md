# studio-code-templates dataset changelog

## v1 (2026-11-28)

Twelve briefs, two per code template (`vite-react`, `next-app`, `next-fullstack`, `node-api`, `node-cli`, `browser-extension`), graded by `gradeCodeBuild` in `src/graders/studio-code-template.ts`. A build passes only when typecheck, build and test exit 0, the template's smoke plan (or, for packages and extensions, the output check) passed where it applies, no protected file changed and every file the case writes sits inside the template's writable roots.

Each case runs the real sandbox runner (`createCodeSandboxRunner`) over a scripted sandbox: the case's `files` are laid over the template's own sources, `sandbox.fail` makes one check exit 1 with the given message, `sandbox.output` is what the build writes to the template's output directory, and `sandbox.smoke` is what the smoke harness reports. Two sentinels stand for manifests: `@template-manifest` is the extension template's own `manifest.json`, and `@template-manifest+all_urls` is the same manifest with `host_permissions: ["<all_urls>"]` added.

One case per template is tagged `gate`; `pnpm eval:smoke` runs those six without a network. The other six each expect one failure reason: a failing test, a protected file, a failed smoke plan, a failing typecheck, a file outside the writable roots and an extension that asks for every site.

These are scripted runs: they check that the templates, the runner and the grader agree, not that a model writes working code. Real installs, builds and tests run in `packages/runtime/src/live/studio-templates.live.test.ts` on the owner's machine (`DELEGATE_SANDBOX=local`).
