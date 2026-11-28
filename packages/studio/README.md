# @delegate/studio

The contracts every Studio workstream builds against (ADR 0017). Three entry points:

| Import | Contents | Runs in |
|---|---|---|
| `@delegate/studio` | zod schemas and types, pure functions, port interfaces | server and browser (no Node imports) |
| `@delegate/studio/node` | hashing, unit ids, preview tokens, key and slug helpers (`node:crypto`) | server only |
| `@delegate/studio/testing` | in-memory fakes for every port and fixtures | tests |

## Map

| File | What it defines |
|---|---|
| `ids.ts` | mission ids, step ids, artifact kinds, event types, archetypes |
| `limits.ts` | `STUDIO_LIMITS`, `STUDIO_BUDGETS`, `STUDIO_RETENTION` |
| `spec.ts` | `ProjectSpec` (the file model), `ProductBrief`, `DesignSpec`, requirements, AI features |
| `catalogue.ts` | `KitCatalogue`, `BlockDefinition`, slot kinds; `validateSpec`, `validateSlots`, `modelSlotsSchema` |
| `ops.ts` | `SpecOp` (the closed set of 19 operations), `applyOps`, `canonicalJson`, `touchedBlocks` |
| `mission.ts` | `StudioInput` (create, change with words, direct edits or a restore, and branch), build units and `UnitResult`, the unit routing table |
| `budget.ts` | `plannedModelCalls` (the largest plan fits its budget), `sliceDecision` (continue or final slice) |
| `datasets.ts` | `DatasetTable` (a parsed, typed CSV), its blob encoding, `loadDatasetTables`, `datasetModelView` |
| `app.ts` | `AppRuntime` (the kit's pure reducer and evaluator), `AppAction`, `AppScenario` |
| `version.ts` | `Project`, `Version`, `ProjectFile`, `ProjectManifest` (one `outputHash` for the files both targets serve, an `exportHash` for the export), the `studio-version` artifact, `PreviewBundle`, `HostedBundle`, `FrameSource`, preview claims |
| `checks.ts` | `VerificationReport`, check ids, `BrowserProbe`, `PublishVerdict`, publish rules |
| `ship.ts` | `StudioShipInput`, `Publication`, reports, `StudioShipResult`, `decideHostedRender` (what a share link serves after a kit update) |
| `ai.ts` | gateway request (one input, no conversation) and response, credentials, publishable key format, `ExportAiConfig` (`delegate-ai.json`) |
| `quota.ts` | quota scopes and limits, `QuotaDecision`, batch takes, `AI_GATEWAY_QUOTA_ORDER`, `quotaAddress` (the only form in which an address is a quota subject) |
| `events.ts` | payloads of the six `studio.*` run events, `foldStudioEvent`, `settledUnits` |
| `rebuild.ts` | `createBaseSpec`, `runBaseRef` and `rebuildRunSpec`: the one way a version is rebuilt from its run's units |
| `bridge.ts` | preview bridge messages, `acceptFrameMessage` |
| `isolation.ts` | the content header set, `decideContentRequest`, `contentPath` |
| `api.ts` | REST request and view schemas, route paths, error codes |
| `copy.ts` | `STUDIO_COPY`: the one wording of every honest state |
| `ports.ts` | one interface per pluggable part, `StudioMissionDeps` |

## Rules

- **A workstream implements a port; it does not change a contract.** If a schema is wrong or missing a field, raise it with the foundation owner. A contract change is one reviewed commit to this package, with its test, before anyone depends on it.
- **Test alone.** Everything a workstream consumes has a fake: `createFakeStudioDeps()` returns a compiler (with an app runtime), scaffolder, checker, publish gate, store and quota store that behave like the real ones: the store refuses what Postgres refuses (a version for an unregistered run, an unchanged version, a guest spec over 48 KB, storage over budget, a denied publisher). Register a run with `memory.registerRun(runId)` before committing a version. The store fake and the database store share one contract test suite.
- **The fakes are not the product.** `createFakeCompiler` renders plain escaped HTML and exists to give other code real files and hashes to work with. Nothing in a product path may import `@delegate/studio/testing`.
- **Honest copy.** User-facing state labels come from `STUDIO_COPY`. Do not write a second wording of "Built without a model".
