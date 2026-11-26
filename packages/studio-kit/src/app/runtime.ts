import { type AppRuntime, type Collection } from "@delegate/studio";

import { EXPR_STEP_BUDGET, evaluateExpression } from "../expr/expression";
import { initialState, reduceState, type CoreCollection } from "./core";

export function coreCollection(collection: Collection): CoreCollection {
  return { id: collection.id, fields: collection.fields, seed: collection.seed };
}

export function createKitAppRuntime(): AppRuntime {
  return {
    stepBudget: EXPR_STEP_BUDGET,
    initial: (collections) => initialState(collections.map(coreCollection)),
    reduce: (state, action, collections) =>
      reduceState(state, action, collections.map(coreCollection)),
    evaluate: (expression, row, rows) => evaluateExpression(expression, row, rows),
  };
}
