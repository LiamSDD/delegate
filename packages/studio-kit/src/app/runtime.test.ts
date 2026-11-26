import {
  type AppAction,
  type AppRuntime,
  type AppScenario,
  type AppState,
  type AppValue,
  type Collection,
  type ProjectSpec,
} from "@delegate/studio";
import { describe, expect, it } from "vitest";

import { kitBlock } from "../catalogue";
import { scaffoldSpec } from "../testing/fixtures";
import { createKitAppRuntime } from "./runtime";

function validValue(field: Collection["fields"][number], index: number): AppValue {
  switch (field.type) {
    case "number":
      return index + 2;
    case "date":
      return "2026-12-0" + String((index % 9) + 1);
    case "boolean":
      return true;
    case "select":
      return field.options?.[0] ?? "x";
    default:
      return `Value ${String(index + 1)}`;
  }
}

function changedValue(field: Collection["fields"][number]): AppValue {
  switch (field.type) {
    case "number":
      return 99;
    case "date":
      return "2027-01-15";
    case "boolean":
      return false;
    case "select":
      return field.options?.[field.options.length - 1] ?? "y";
    default:
      return "Changed";
  }
}

export function runScenario(
  runtime: AppRuntime,
  collection: Collection,
  scenario: AppScenario,
): string[] {
  const failures: string[] = [];
  const start = runtime.initial([collection]);
  let state: AppState = start;
  for (const step of scenario.when) {
    const rows = state[collection.id] ?? [];
    let action: AppAction | null = null;
    if (step === "add_row")
      action = {
        type: "add",
        collectionId: collection.id,
        rowId: `new-${String(rows.length + 1)}`,
        values: Object.fromEntries(
          collection.fields
            .filter((field) => field.computed === undefined)
            .map((field, index) => [field.id, validValue(field, index)]),
        ),
      };
    else if (rows[0] !== undefined && step === "update_first_row") {
      const editable =
        collection.fields.find(
          (field) => field.computed === undefined && field.required !== true,
        ) ?? collection.fields.find((field) => field.computed === undefined);
      if (editable !== undefined)
        action = {
          type: "update",
          collectionId: collection.id,
          rowId: rows[0].id,
          values: { [editable.id]: changedValue(editable) },
        };
    } else if (rows[0] !== undefined && step === "remove_first_row")
      action = { type: "remove", collectionId: collection.id, rowId: rows[0].id };
    if (action !== null) state = runtime.reduce(state, action, [collection]);
  }
  const before = (start[collection.id] ?? []).length;
  const after = state[collection.id] ?? [];
  for (const expectation of scenario.then) {
    if (expectation === "row_count_plus_one" && after.length !== before + 1)
      failures.push(`${String(before)} rows became ${String(after.length)}`);
    if (expectation === "row_count_minus_one" && after.length !== before - 1)
      failures.push(`${String(before)} rows became ${String(after.length)}`);
    if (expectation === "row_count_same" && after.length !== before)
      failures.push(`${String(before)} rows became ${String(after.length)}`);
    if (expectation === "required_fields_kept")
      for (const current of after)
        for (const field of collection.fields.filter((candidate) => candidate.required === true))
          if (
            current.values[field.id] === null ||
            current.values[field.id] === undefined ||
            current.values[field.id] === ""
          )
            failures.push(`${current.id}.${field.id} lost`);
    if (expectation === "computed_fields_defined")
      for (const current of after)
        for (const field of collection.fields.filter(
          (candidate) => candidate.computed !== undefined,
        )) {
          const result = runtime.evaluate(field.computed ?? "", current, after);
          if (!result.ok) failures.push(`${current.id}.${field.id} ${result.reason}`);
        }
  }
  return failures;
}

function habitCollection(): Collection {
  const collection = scaffoldSpec("tracker").collections[0];
  if (collection === undefined) throw new Error("the habit tracker has no collection");
  return collection;
}

function appScaffolds(): ProjectSpec[] {
  return [
    scaffoldSpec("tracker"),
    scaffoldSpec("tracker", { brief: "A task tracker with a calendar and a kanban board" }),
    scaffoldSpec("tracker", { brief: "An expenses tracker for my budget" }),
    scaffoldSpec("tracker", { brief: "A reading list tracker for books" }),
    scaffoldSpec("tracker", { brief: "A workout log" }),
    scaffoldSpec("tracker", { brief: "A plant watering tracker" }),
    scaffoldSpec("directory"),
    scaffoldSpec("dashboard"),
  ];
}

describe("the kit app runtime", () => {
  const runtime = createKitAppRuntime();

  it("passes every scenario of every app block in every app scaffold", () => {
    let checked = 0;
    for (const spec of appScaffolds())
      for (const page of spec.pages)
        for (const block of page.blocks) {
          const definition = kitBlock(block.type);
          if (definition?.family !== "app") continue;
          const collection = spec.collections.find(
            (candidate) => candidate.id === block.slots.collection,
          );
          expect(collection, `${spec.name}/${block.id}`).toBeDefined();
          if (collection === undefined) continue;
          expect(definition.scenarios?.length ?? 0).toBeGreaterThan(0);
          for (const scenario of definition.scenarios ?? []) {
            expect(
              runScenario(runtime, collection, scenario),
              `${spec.name}/${block.id}/${scenario.id}`,
            ).toEqual([]);
            checked += 1;
          }
        }
    expect(checked).toBeGreaterThan(30);
  });

  it("starts from the seed rows with computed fields filled in", () => {
    const collection = habitCollection();
    const state = runtime.initial([collection]);
    expect(state.habits?.map((row) => row.values.progress)).toEqual([57, 71, 0]);
    expect(state.habits?.[0]?.id).toBe("habits-1");
  });

  it("is pure: the same input gives the same output and the input is never changed", () => {
    const collection = habitCollection();
    const state = runtime.initial([collection]);
    const frozen = JSON.stringify(state);
    const action: AppAction = {
      type: "update",
      collectionId: "habits",
      rowId: "habits-1",
      values: { done: 7 },
    };
    const first = runtime.reduce(state, action, [collection]);
    const second = runtime.reduce(state, action, [collection]);
    expect(JSON.stringify(first)).toBe(JSON.stringify(second));
    expect(JSON.stringify(state)).toBe(frozen);
    expect(first.habits?.[0]?.values.progress).toBe(100);
    expect(JSON.stringify(runtime.initial([collection]))).toBe(frozen);
  });

  it("refuses rows that break the collection's rules and leaves the state as it was", () => {
    const collection = habitCollection();
    const state = runtime.initial([collection]);
    const refused: AppAction[] = [
      { type: "add", collectionId: "habits", rowId: "x1", values: { cadence: "Daily" } },
      {
        type: "add",
        collectionId: "habits",
        rowId: "x2",
        values: { name: "Swim", cadence: "Hourly" },
      },
      {
        type: "add",
        collectionId: "habits",
        rowId: "x3",
        values: { name: "Swim", cadence: "Daily", goal: "lots" },
      },
      {
        type: "add",
        collectionId: "habits",
        rowId: "habits-1",
        values: { name: "Swim", cadence: "Daily" },
      },
      { type: "update", collectionId: "habits", rowId: "habits-1", values: { name: "" } },
      { type: "update", collectionId: "habits", rowId: "nope", values: { name: "Swim" } },
      { type: "remove", collectionId: "habits", rowId: "nope" },
      { type: "add", collectionId: "elsewhere", rowId: "x4", values: { name: "Swim" } },
    ];
    for (const action of refused)
      expect(runtime.reduce(state, action, [collection]), JSON.stringify(action)).toBe(state);
    const added = runtime.reduce(
      state,
      {
        type: "add",
        collectionId: "habits",
        rowId: "x5",
        values: { name: "Swim", cadence: "Daily", progress: 1_000, extra: "ignored" },
      },
      [collection],
    );
    expect(added.habits?.at(-1)?.values).toMatchObject({ name: "Swim", progress: 0, today: false });
    expect(added.habits?.at(-1)?.values).not.toHaveProperty("extra");
  });

  it("evaluates with the same total, budgeted language as computed fields", () => {
    expect(runtime.evaluate("count()", { id: "a", values: {} }, [])).toEqual({
      ok: true,
      value: 0,
    });
    expect(runtime.evaluate("name.length", { id: "a", values: { name: "x" } }, [])).toEqual({
      ok: false,
      reason: "syntax",
    });
    expect(runtime.stepBudget).toBeGreaterThan(0);
  });
});
