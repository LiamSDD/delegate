import { evaluateExpression, type ExprRow, type ExprValue } from "../expr/expression";

export type CoreFieldType = "text" | "number" | "date" | "boolean" | "select";

export interface CoreField {
  id: string;
  label: string;
  type: CoreFieldType;
  required?: boolean | undefined;
  options?: readonly string[] | undefined;
  computed?: string | undefined;
}

export interface CoreCollection {
  id: string;
  fields: readonly CoreField[];
  seed: readonly Readonly<Record<string, string | number | boolean>>[];
}

export interface CoreRow {
  id: string;
  values: Readonly<Record<string, ExprValue>>;
}

export type CoreState = Readonly<Record<string, readonly CoreRow[]>>;

export type CoreAction =
  | { type: "add"; collectionId: string; rowId: string; values: Readonly<Record<string, unknown>> }
  | {
      type: "update";
      collectionId: string;
      rowId: string;
      values: Readonly<Record<string, unknown>>;
    }
  | { type: "remove"; collectionId: string; rowId: string };

export const APP_ROW_LIMIT = 500;
export const APP_TEXT_MAX_CHARS = 2_000;
export const APP_ROW_ID_PATTERN = /^[A-Za-z0-9_-]{1,40}$/;

const CORE_DATE = /^\d{4}-\d{2}-\d{2}$/;
const CORE_INVALID = Symbol("invalid");

export function coreValidDate(value: string): boolean {
  if (!CORE_DATE.test(value)) return false;
  const time = Date.parse(`${value}T00:00:00Z`);
  return !Number.isNaN(time) && new Date(time).toISOString().slice(0, 10) === value;
}

export function coerceFieldValue(
  field: CoreField,
  value: unknown,
): ExprValue | typeof CORE_INVALID {
  if (value === null || value === undefined) return null;
  switch (field.type) {
    case "text":
      if (typeof value === "number" && Number.isFinite(value)) return String(value);
      if (typeof value !== "string") return CORE_INVALID;
      if (value.length > APP_TEXT_MAX_CHARS) return CORE_INVALID;
      return value.trim() === "" ? null : value;
    case "number": {
      if (typeof value === "number") return Number.isFinite(value) ? value : CORE_INVALID;
      if (typeof value !== "string") return CORE_INVALID;
      const trimmed = value.trim();
      if (trimmed === "") return null;
      if (!/^-?\d{1,15}(?:\.\d{1,6})?$/.test(trimmed)) return CORE_INVALID;
      return Number(trimmed);
    }
    case "date":
      if (typeof value !== "string") return CORE_INVALID;
      if (value.trim() === "") return null;
      return coreValidDate(value) ? value : CORE_INVALID;
    case "boolean":
      if (typeof value === "boolean") return value;
      if (value === "true" || value === "on") return true;
      if (value === "false" || value === "") return false;
      return CORE_INVALID;
    case "select":
      if (typeof value !== "string") return CORE_INVALID;
      if (value === "") return null;
      if (field.options !== undefined && field.options.length > 0 && !field.options.includes(value))
        return CORE_INVALID;
      return value.length > APP_TEXT_MAX_CHARS ? CORE_INVALID : value;
  }
}

function coreIsEmpty(value: ExprValue | undefined): boolean {
  return value === null || value === undefined || value === "";
}

function coreBaseValues(
  collection: CoreCollection,
  input: Readonly<Record<string, unknown>>,
  previous: Readonly<Record<string, ExprValue>> | null,
): Record<string, ExprValue> | null {
  const values: Record<string, ExprValue> = {};
  for (const field of collection.fields) {
    if (field.computed !== undefined) {
      values[field.id] = null;
      continue;
    }
    const given = Object.hasOwn(input, field.id) ? input[field.id] : undefined;
    if (given === undefined) {
      const kept = previous === null ? null : (previous[field.id] ?? null);
      values[field.id] =
        field.type === "boolean" && kept === null && previous === null ? false : kept;
      continue;
    }
    const value = coerceFieldValue(field, given);
    if (value === CORE_INVALID) return null;
    values[field.id] = field.type === "boolean" && value === null ? false : value;
  }
  for (const field of collection.fields)
    if (field.required === true && field.computed === undefined && coreIsEmpty(values[field.id]))
      return null;
  return values;
}

export function computeRows(collection: CoreCollection, rows: readonly CoreRow[]): CoreRow[] {
  let current: CoreRow[] = rows.map((row) => ({ id: row.id, values: { ...row.values } }));
  for (const field of collection.fields) {
    const expression = field.computed;
    if (expression === undefined) continue;
    const snapshot: readonly ExprRow[] = current;
    current = current.map((row) => {
      const result = evaluateExpression(expression, row, snapshot);
      return { id: row.id, values: { ...row.values, [field.id]: result.ok ? result.value : null } };
    });
  }
  return current;
}

export function seedRows(collection: CoreCollection): CoreRow[] {
  const rows: CoreRow[] = [];
  collection.seed.forEach((seed, index) => {
    const values = coreBaseValues(collection, seed, null);
    if (values !== null) rows.push({ id: `${collection.id}-${String(index + 1)}`, values });
  });
  return computeRows(collection, rows);
}

export function initialState(collections: readonly CoreCollection[]): CoreState {
  const state: Record<string, readonly CoreRow[]> = {};
  for (const collection of collections) state[collection.id] = seedRows(collection);
  return state;
}

export function restoreRows(collection: CoreCollection, stored: unknown): CoreRow[] | null {
  if (!Array.isArray(stored) || stored.length > APP_ROW_LIMIT) return null;
  const rows: CoreRow[] = [];
  const seen = new Set<string>();
  for (const entry of stored as unknown[]) {
    if (typeof entry !== "object" || entry === null) return null;
    const { id, values } = entry as { id?: unknown; values?: unknown };
    if (typeof id !== "string" || !APP_ROW_ID_PATTERN.test(id) || seen.has(id)) return null;
    if (typeof values !== "object" || values === null) return null;
    const base = coreBaseValues(collection, values as Record<string, unknown>, null);
    if (base === null) return null;
    seen.add(id);
    rows.push({ id, values: base });
  }
  return computeRows(collection, rows);
}

export function reduceState(
  state: CoreState,
  action: CoreAction,
  collections: readonly CoreCollection[],
): CoreState {
  const collection = collections.find((candidate) => candidate.id === action.collectionId);
  if (collection === undefined) return state;
  if (!APP_ROW_ID_PATTERN.test(action.rowId)) return state;
  const rows = state[collection.id] ?? [];
  let next: CoreRow[];
  if (action.type === "add") {
    if (rows.length >= APP_ROW_LIMIT || rows.some((row) => row.id === action.rowId)) return state;
    const values = coreBaseValues(collection, action.values, null);
    if (values === null) return state;
    next = [...rows, { id: action.rowId, values }];
  } else if (action.type === "update") {
    const target = rows.find((row) => row.id === action.rowId);
    if (target === undefined) return state;
    const values = coreBaseValues(collection, action.values, target.values);
    if (values === null) return state;
    next = rows.map((row) => (row.id === action.rowId ? { id: row.id, values } : row));
  } else {
    if (!rows.some((row) => row.id === action.rowId)) return state;
    next = rows.filter((row) => row.id !== action.rowId);
  }
  return { ...state, [collection.id]: computeRows(collection, next) };
}
