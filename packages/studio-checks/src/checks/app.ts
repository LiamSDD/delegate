import {
  type APP_EVALUATION_FAILURES,
  type AppAction,
  type AppRow,
  type AppRuntime,
  type AppScenario,
  type AppState,
  type AppValue,
  type CheckResult,
  type Collection,
  type CollectionField,
} from "@delegate/studio";

import { type BlockView, type CheckContext } from "../checker/context";
import { emit, makeResult, plural, quote, skipped, type Finding } from "../checker/results";

function refs(
  view: BlockView,
  kind: "collection-ref" | "dataset-ref" | "field-ref" | "feature-ref",
): { slot: string; value: string }[] {
  const found: { slot: string; value: string }[] = [];
  for (const slot of view.definition?.slots ?? []) {
    if (slot.kind === "list") {
      for (const field of slot.item)
        if (field.kind === kind) {
          const items = view.block.slots[slot.name];
          if (Array.isArray(items))
            for (const item of items) {
              const value = item[field.name];
              if (typeof value === "string") found.push({ slot: slot.name, value });
            }
        }
      continue;
    }
    const value = view.block.slots[slot.name];
    if (slot.kind === kind && typeof value === "string") found.push({ slot: slot.name, value });
  }
  return found;
}

function boundBlocks(context: CheckContext): BlockView[] {
  return context.blocks.filter(
    (view) =>
      view.definition?.family === "app" ||
      (view.definition?.slots ?? []).some(
        (slot) =>
          slot.kind === "collection-ref" ||
          slot.kind === "dataset-ref" ||
          slot.kind === "field-ref",
      ),
  );
}

function valueMatches(field: CollectionField, value: unknown): boolean {
  switch (field.type) {
    case "number":
      return typeof value === "number" && Number.isFinite(value);
    case "boolean":
      return typeof value === "boolean";
    case "date":
      return typeof value === "string" && /^\d{4}-\d{2}-\d{2}/.test(value);
    case "select":
      return typeof value === "string" && (field.options ?? []).includes(value);
    case "text":
      return typeof value === "string";
  }
}

function describeType(field: CollectionField): string {
  return field.type === "select"
    ? `one of ${(field.options ?? []).join(", ") || "its options"}`
    : `a ${field.type}`;
}

export function appReferences(context: CheckContext): CheckResult[] {
  const title = "App blocks point at real lists and fields";
  const findings: Finding[] = [];
  const { spec, runtime } = context;
  const collections = new Map(spec.collections.map((collection) => [collection.id, collection]));
  const datasets = new Map(spec.datasets.map((dataset) => [dataset.id, dataset]));
  let references = 0;
  for (const view of boundBlocks(context)) {
    const location = { pageId: view.page.id, blockId: view.block.id };
    const here = context.describe(location);
    const boundCollections = refs(view, "collection-ref").map((ref) => {
      references += 1;
      const collection = collections.get(ref.value);
      if (collection === undefined)
        findings.push({
          status: "fail",
          evidence: `${here}, the block shows the list ${quote(ref.value, 30)}, which does not exist.`,
          ...location,
          slot: ref.slot,
        });
      return collection;
    });
    const boundDatasets = refs(view, "dataset-ref").map((ref) => {
      references += 1;
      const dataset = datasets.get(ref.value);
      if (dataset === undefined) {
        findings.push({
          status: "fail",
          evidence: `${here}, the block charts the dataset ${quote(ref.value, 30)}, which was never uploaded.`,
          ...location,
          slot: ref.slot,
        });
        return undefined;
      }
      if (context.input.datasets !== undefined && !context.input.datasets.has(dataset.blobSha256))
        findings.push({
          status: "fail",
          evidence: `${here}, the rows of ${quote(dataset.name, 40)} were not available, so the chart would be empty.`,
          ...location,
          slot: ref.slot,
        });
      return dataset;
    });
    const knownFields = new Set<string>([
      ...boundCollections.flatMap(
        (collection) => collection?.fields.map((field) => field.id) ?? [],
      ),
      ...boundDatasets.flatMap((dataset) => dataset?.columns.map((column) => column.id) ?? []),
    ]);
    const scoped = boundCollections.length + boundDatasets.length > 0;
    for (const ref of refs(view, "field-ref")) {
      references += 1;
      if (
        scoped
          ? knownFields.has(ref.value)
          : spec.collections.some((collection) =>
              collection.fields.some((field) => field.id === ref.value),
            ) ||
            spec.datasets.some((dataset) =>
              dataset.columns.some((column) => column.id === ref.value),
            )
      )
        continue;
      findings.push({
        status: "fail",
        evidence: `${here}, the block uses the field ${quote(ref.value, 30)}, which is not in the list it shows.`,
        ...location,
        slot: ref.slot,
      });
    }
    for (const ref of refs(view, "feature-ref")) {
      references += 1;
      if (!spec.aiFeatures.some((feature) => feature.id === ref.value))
        findings.push({
          status: "fail",
          evidence: `${here}, the block calls the AI feature ${quote(ref.value, 30)}, which is not set up.`,
          ...location,
          slot: ref.slot,
        });
    }
  }
  let evaluated = 0;
  const initial = runtime === null ? null : safely(() => runtime.initial(spec.collections));
  for (const collection of spec.collections) {
    const fields = new Map(collection.fields.map((field) => [field.id, field]));
    for (const field of collection.fields)
      if (field.type === "select" && (field.options ?? []).length === 0)
        findings.push({
          status: "fail",
          evidence: `In the ${collection.name} list, ${quote(field.label, 30)} is a choice with no options.`,
        });
    collection.seed.forEach((row, index) => {
      for (const [key, value] of Object.entries(row)) {
        const field = fields.get(key);
        if (field === undefined) {
          findings.push({
            status: "fail",
            evidence: `Starting row ${String(index + 1)} of ${collection.name} fills ${quote(key, 30)}, which is not one of its fields.`,
          });
          continue;
        }
        if (field.computed !== undefined) {
          findings.push({
            status: "warn",
            evidence: `Starting row ${String(index + 1)} of ${collection.name} sets ${quote(field.label, 30)}, which is worked out by a formula and will be replaced.`,
          });
          continue;
        }
        if (!valueMatches(field, value))
          findings.push({
            status: "fail",
            evidence: `Starting row ${String(index + 1)} of ${collection.name} has ${quote(String(value), 30)} in ${quote(field.label, 30)}, which should be ${describeType(field)}.`,
          });
      }
      for (const field of collection.fields)
        if (
          field.required === true &&
          field.computed === undefined &&
          (row[field.id] === undefined || row[field.id] === "")
        )
          findings.push({
            status: "fail",
            evidence: `Starting row ${String(index + 1)} of ${collection.name} leaves the required field ${quote(field.label, 30)} empty.`,
          });
    });
    const computed = collection.fields.filter((field) => field.computed !== undefined);
    if (computed.length === 0 || runtime === null || initial?.ok !== true) continue;
    const rows = initial.value[collection.id] ?? [];
    const sample: AppRow = rows[0] ?? { id: "check-empty", values: {} };
    for (const field of computed) {
      evaluated += 1;
      const result = safely(() => runtime.evaluate(field.computed ?? "", sample, rows));
      const evaluation = result.ok
        ? result.value
        : { ok: false as const, reason: "syntax" as const };
      if (!evaluation.ok)
        findings.push({
          status: "fail",
          evidence: `In the ${collection.name} list, the formula for ${quote(field.label, 30)} (${quote(field.computed ?? "", 40)}) cannot be worked out: ${REASON_WORDS[evaluation.reason]}.`,
          measured: evaluation.reason,
        });
    }
  }
  if (initial !== null && !initial.ok)
    findings.push({
      status: "fail",
      evidence: `The app could not load its starting rows: ${initial.error}.`,
    });
  const formulas = spec.collections.reduce(
    (sum, collection) =>
      sum + collection.fields.filter((field) => field.computed !== undefined).length,
    0,
  );
  const formulaNote =
    formulas === 0
      ? ""
      : runtime === null
        ? ` ${plural(formulas, "formula")} not evaluated: no app runtime was supplied.`
        : ` ${plural(evaluated, "formula")} evaluated.`;
  return emit("app.references", title, findings, {
    status: "pass",
    evidence:
      references + spec.collections.length === 0
        ? "The site has no app blocks, lists or charts."
        : `${plural(references, "reference")} ${references === 1 ? "resolves" : "resolve"} to real lists, fields and datasets; starting rows of ${plural(spec.collections.length, "list")} have the right types.${formulaNote}`,
    measured: references,
  });
}

const REASON_WORDS: Readonly<Record<(typeof APP_EVALUATION_FAILURES)[number], string>> = {
  syntax: "it is not a formula the kit understands",
  reference: "it uses a field that does not exist",
  type: "it mixes text and numbers",
  budget: "it takes too many steps",
};

function safely<T>(run: () => T): { ok: true; value: T } | { ok: false; error: string } {
  try {
    return { ok: true, value: run() };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message.slice(0, 120) : "unknown error",
    };
  }
}

function validValue(field: CollectionField): AppValue {
  switch (field.type) {
    case "number":
      return 1;
    case "boolean":
      return true;
    case "date":
      return "2026-01-15";
    case "select":
      return field.options?.[0] ?? "";
    case "text":
      return `Check ${field.label}`.slice(0, 60);
  }
}

function changedValue(field: CollectionField, current: AppValue | undefined): AppValue {
  switch (field.type) {
    case "number":
      return typeof current === "number" ? current + 1 : 2;
    case "boolean":
      return current !== true;
    case "date":
      return current === "2026-02-01" ? "2026-03-01" : "2026-02-01";
    case "select": {
      const options = field.options ?? [];
      return options.find((option) => option !== current) ?? options[0] ?? "";
    }
    case "text":
      return current === "Changed by Checks" ? "Changed again by Checks" : "Changed by Checks";
  }
}

interface ScenarioRun {
  passed: boolean;
  evidence: string;
}

const STEP_WORDS: Readonly<Record<AppScenario["when"][number], string>> = {
  add_row: "added a row",
  update_first_row: "changed the first row",
  remove_first_row: "removed the first row",
};

function runScenario(
  runtime: AppRuntime,
  collections: readonly Collection[],
  collection: Collection,
  scenario: AppScenario,
): ScenarioRun {
  const editable = collection.fields.filter((field) => field.computed === undefined);
  let state: AppState = runtime.initial(collections);
  const before = (state[collection.id] ?? []).length;
  let next = 0;
  for (const step of scenario.when) {
    const rows = state[collection.id] ?? [];
    let action: AppAction;
    if (step === "add_row") {
      next += 1;
      action = {
        type: "add",
        collectionId: collection.id,
        rowId: `check-row-${String(next)}`,
        values: Object.fromEntries(editable.map((field) => [field.id, validValue(field)])),
      };
    } else {
      const first = rows[0];
      if (first === undefined)
        return {
          passed: false,
          evidence: `${scenario.title}: there was no row to ${step === "remove_first_row" ? "remove" : "change"}.`,
        };
      if (step === "remove_first_row")
        action = { type: "remove", collectionId: collection.id, rowId: first.id };
      else {
        const field = editable[0];
        if (field === undefined)
          return {
            passed: false,
            evidence: `${scenario.title}: the list has no field that can be changed.`,
          };
        action = {
          type: "update",
          collectionId: collection.id,
          rowId: first.id,
          values: { [field.id]: changedValue(field, first.values[field.id]) },
        };
      }
    }
    state = runtime.reduce(state, action, collections);
  }
  const rows = state[collection.id] ?? [];
  const after = rows.length;
  const did = scenario.when.map((step) => STEP_WORDS[step]).join(", then ");
  const counts = `${plural(before, "row")} became ${String(after)}`;
  for (const expectation of scenario.then) {
    if (expectation === "row_count_plus_one" && after !== before + 1)
      return {
        passed: false,
        evidence: `${scenario.title}: Checks ${did}; it expected one more row, but ${counts}.`,
      };
    if (expectation === "row_count_minus_one" && after !== before - 1)
      return {
        passed: false,
        evidence: `${scenario.title}: Checks ${did}; it expected one row fewer, but ${counts}.`,
      };
    if (expectation === "row_count_same" && after !== before)
      return {
        passed: false,
        evidence: `${scenario.title}: Checks ${did}; the number of rows should not change, but ${counts}.`,
      };
    if (expectation === "computed_fields_defined")
      for (const field of collection.fields) {
        if (field.computed === undefined) continue;
        for (const row of rows) {
          const evaluation = runtime.evaluate(field.computed, row, rows);
          if (!evaluation.ok || evaluation.value === null)
            return {
              passed: false,
              evidence: `${scenario.title}: after Checks ${did}, ${quote(field.label, 30)} could not be worked out for a row${evaluation.ok ? "" : ` (${REASON_WORDS[evaluation.reason]})`}.`,
            };
        }
      }
    if (expectation === "required_fields_kept")
      for (const field of collection.fields) {
        if (field.required !== true || field.computed !== undefined) continue;
        if (
          rows.some(
            (row) =>
              row.values[field.id] === undefined ||
              row.values[field.id] === null ||
              row.values[field.id] === "",
          )
        )
          return {
            passed: false,
            evidence: `${scenario.title}: after Checks ${did}, a row lost its required ${quote(field.label, 30)}.`,
          };
      }
  }
  return { passed: true, evidence: `${scenario.title}: ${counts}.` };
}

export function appScenarios(context: CheckContext): CheckResult[] {
  const title = "App blocks behave as they should";
  const apps = context.blocks.filter((view) => view.definition?.family === "app");
  if (apps.length === 0)
    return [
      makeResult("app.scenarios", title, {
        status: "pass",
        evidence: "The site has no app blocks, so there is no behaviour to run.",
        measured: 0,
      }),
    ];
  const runtime = context.runtime;
  if (runtime === null)
    return skipped(
      "app.scenarios",
      title,
      `${plural(apps.length, "app block")} not run: no app runtime was supplied to the checker, so adding, changing and removing rows could not be tried.`,
    );
  const results: Finding[] = [];
  const passes: CheckResult[] = [];
  for (const view of apps) {
    const location = { pageId: view.page.id, blockId: view.block.id };
    const here = context.describe(location);
    const scenarios = view.definition?.scenarios ?? [];
    if (scenarios.length === 0) {
      results.push({
        status: "fail",
        evidence: `${here}, the block declares no behaviour to test, so nobody can tell whether it works.`,
        ...location,
      });
      continue;
    }
    const collectionId = refs(view, "collection-ref")[0]?.value;
    const collection = context.spec.collections.find((candidate) => candidate.id === collectionId);
    if (collection === undefined) {
      results.push({
        status: "fail",
        evidence: `${here}, the block is not connected to a list, so its behaviour cannot be run.`,
        ...location,
      });
      continue;
    }
    const runs = scenarios.map((scenario) => {
      const run = safely(() =>
        runScenario(runtime, context.spec.collections, collection, scenario),
      );
      return run.ok
        ? run.value
        : {
            passed: false,
            evidence: `${scenario.title}: the app stopped with an error (${run.error}).`,
          };
    });
    const failed = runs.filter((run) => !run.passed);
    if (failed.length > 0) {
      for (const run of failed.slice(0, 2))
        results.push({
          status: "fail",
          evidence: `${here}: ${run.evidence}`,
          ...location,
          measured: `${String(runs.length - failed.length)} of ${String(runs.length)}`,
        });
      continue;
    }
    passes.push(
      makeResult("app.scenarios", title, {
        status: "pass",
        evidence: `${here}: ${runs.map((run) => run.evidence).join(" ")}`,
        ...location,
        measured: `${String(runs.length)} of ${String(runs.length)}`,
      }),
    );
  }
  const failures =
    results.length === 0
      ? []
      : emit("app.scenarios", title, results, { status: "pass", evidence: "" });
  const room = Math.max(2, 13 - failures.length);
  if (passes.length <= room) return [...failures, ...passes];
  const rest = passes.length - (room - 1);
  return [
    ...failures,
    ...passes.slice(0, room - 1),
    makeResult("app.scenarios", title, {
      status: "pass",
      evidence: `${plural(rest, "more app block")} ran every scenario it declares and passed.`,
      measured: rest,
    }),
  ];
}
