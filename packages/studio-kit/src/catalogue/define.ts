import {
  ARCHETYPES,
  type AppScenario,
  type Archetype,
  type BlockDefinition,
  type ListSlotDefinition,
  type ScalarSlotDefinition,
} from "@delegate/studio";

export const ALL: Archetype[] = [...ARCHETYPES];
export const SITES: Archetype[] = ["landing", "business", "portfolio", "directory", "intake"];
export const APPS: Archetype[] = ["tracker", "directory", "intake", "dashboard"];

interface ScalarOptions {
  required?: boolean;
  by?: "model" | "code";
  fallback?: string | number | boolean;
}

function scalar(
  kind: ScalarSlotDefinition["kind"],
  name: string,
  label: string,
  options: ScalarOptions & { maxChars?: number; values?: string[]; min?: number; max?: number },
): ScalarSlotDefinition {
  return {
    name,
    kind,
    label,
    required: options.required ?? true,
    filledBy: options.by ?? "model",
    ...(options.maxChars === undefined ? {} : { maxChars: options.maxChars }),
    ...(options.values === undefined ? {} : { options: options.values }),
    ...(options.min === undefined ? {} : { min: options.min }),
    ...(options.max === undefined ? {} : { max: options.max }),
    ...(options.fallback === undefined ? {} : { fallback: options.fallback }),
  };
}

export const slot = {
  text: (name: string, label: string, maxChars: number, options: ScalarOptions = {}) =>
    scalar("text", name, label, { ...options, maxChars }),
  longtext: (name: string, label: string, maxChars: number, options: ScalarOptions = {}) =>
    scalar("longtext", name, label, { ...options, maxChars }),
  link: (name: string, label: string, options: ScalarOptions = {}) =>
    scalar("link", name, label, { by: "code", ...options }),
  choice: (name: string, label: string, values: string[], options: ScalarOptions = {}) =>
    scalar("enum", name, label, { ...options, values }),
  number: (name: string, label: string, min: number, max: number, options: ScalarOptions = {}) =>
    scalar("number", name, label, { by: "code", ...options, min, max }),
  boolean: (name: string, label: string, options: ScalarOptions = {}) =>
    scalar("boolean", name, label, { by: "code", required: false, ...options }),
  icon: (name: string, label: string, options: ScalarOptions = {}) =>
    scalar("icon", name, label, { by: "code", required: false, ...options }),
  collection: (name = "collection", label = "Collection") =>
    scalar("collection-ref", name, label, { by: "code" }),
  dataset: (name = "dataset", label = "Dataset") =>
    scalar("dataset-ref", name, label, { by: "code" }),
  field: (name: string, label: string, options: ScalarOptions = {}) =>
    scalar("field-ref", name, label, { by: "code", ...options }),
  feature: (name = "feature", label = "AI feature") =>
    scalar("feature-ref", name, label, { by: "code" }),
  list: (
    name: string,
    label: string,
    range: [number, number],
    item: ScalarSlotDefinition[],
    options: { required?: boolean; by?: "model" | "code" } = {},
  ): ListSlotDefinition => ({
    name,
    kind: "list",
    label,
    required: options.required ?? true,
    minItems: range[0],
    maxItems: range[1],
    item,
    filledBy: options.by ?? "model",
  }),
};

export const COLLECTION_SCENARIOS: AppScenario[] = [
  {
    id: "add-row",
    title: "Adding a row keeps every row valid",
    when: ["add_row"],
    then: ["row_count_plus_one", "required_fields_kept", "computed_fields_defined"],
  },
  {
    id: "change-row",
    title: "Changing the first row keeps its required fields",
    when: ["add_row", "update_first_row"],
    then: ["row_count_plus_one", "required_fields_kept", "computed_fields_defined"],
  },
  {
    id: "remove-row",
    title: "Removing a row takes exactly one row away",
    when: ["add_row", "remove_first_row"],
    then: ["row_count_same", "computed_fields_defined"],
  },
];

export function block(definition: BlockDefinition): BlockDefinition {
  return definition;
}
