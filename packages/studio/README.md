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
| `mission.ts` | `StudioInput` (create and change), build units and `UnitResult`, the unit routing table |
| `version.ts` | `Project`, `Version`, `ProjectFile`, `ProjectManifest`, the `studio-version` artifact, `PreviewBundle`, preview claims |
| `checks.ts` | `VerificationReport`, check ids, `BrowserProbe`, `PublishVerdict`, publish rules |
| `ship.ts` | `StudioShipInput`, `Publication`, reports, `StudioShipResult` |
| `ai.ts` | gateway request and response, credentials, publishable key format |
| `quota.ts` | quota scopes and limits, `QuotaDecision` |
| `events.ts` | payloads of the six `studio.*` run events, `foldStudioEvent`, `settledUnits` |
| `rebuild.ts` | `rebuildSpec`: a version from its run's units |
| `bridge.ts` | preview bridge messages, `acceptFrameMessage` |
| `isolation.ts` | the content header set, `decideContentRequest`, `contentPath` |
| `api.ts` | REST request and view schemas, route paths, error codes |
| `copy.ts` | `STUDIO_COPY`: the one wording of every honest state |
| `ports.ts` | one interface per pluggable part, `StudioMissionDeps` |

## Rules

- **A workstream implements a port; it does not change a contract.** If a schema is wrong or missing a field, raise it with the foundation owner. A contract change is one reviewed commit to this package, with its test, before anyone depends on it.
- **Test alone.** Everything a workstream consumes has a fake: `createFakeStudioDeps()` returns a compiler, scaffolder, checker, publish gate, store, quota store and continuation driver that behave like the real ones (limits, publishing rules, expiry). The store fake and the database store share one contract test suite.
- **The fakes are not the product.** `createFakeCompiler` renders plain escaped HTML and exists to give other code real files and hashes to work with. Nothing in a product path may import `@delegate/studio/testing`.
- **Honest copy.** User-facing state labels come from `STUDIO_COPY`. Do not write a second wording of "Built without a model".
