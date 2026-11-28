"use client";

import {
  catalogProvider,
  loadProviderCatalog,
  MODEL_ROLES,
  type EffortLevel,
  type ModelRole,
} from "@delegate/runtime";

import { MODELS_COPY, modelSuggestions } from "@/lib/models-settings";

import { type CredentialRow } from "./credential-list";
import { inputClass } from "./shared";

export type RoleChoice = Record<
  ModelRole,
  { credentialId: string; model: string; effort?: EffortLevel | null }[]
>;

const ROLE_TEXT: Record<ModelRole, { label: string; help: string }> = {
  planner: { label: "Planner", help: "Plans the work and writes the final deliverable." },
  worker: { label: "Worker", help: "Does each step: research, code, analysis." },
  fast: { label: "Fast", help: "Short checks and classifications." },
};

export function RolePicker({
  credentials,
  roles,
  liveModels,
  onChange,
}: {
  credentials: readonly CredentialRow[];
  roles: RoleChoice;
  liveModels: Readonly<Record<string, readonly string[]>>;
  onChange: (roles: RoleChoice) => void;
}) {
  const catalog = loadProviderCatalog();
  return (
    <div className="flex flex-col gap-5">
      <p className="text-xs text-text-muted">{MODELS_COPY.anyModel}</p>
      {MODEL_ROLES.map((role) => {
        const choice = roles[role][0];
        const credential = credentials.find((row) => row.id === choice?.credentialId);
        const suggestions =
          credential === undefined
            ? []
            : modelSuggestions(
                catalogProvider(catalog, credential.providerId),
                liveModels[credential.id] ?? [],
              );
        const listId = `models-${role}`;
        return (
          <fieldset key={role} className="flex flex-col gap-2">
            <legend className="text-sm font-medium text-text">{ROLE_TEXT[role].label}</legend>
            <p className="text-xs text-text-muted">{ROLE_TEXT[role].help}</p>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
              <select
                aria-label={`${ROLE_TEXT[role].label} key`}
                className={inputClass}
                value={choice?.credentialId ?? ""}
                onChange={(event) => {
                  const id = event.target.value;
                  onChange({
                    ...roles,
                    [role]:
                      id === ""
                        ? []
                        : [{ credentialId: id, model: choice?.model ?? "", effort: null }],
                  });
                }}
              >
                <option value="">Free models</option>
                {credentials.map((row) => (
                  <option key={row.id} value={row.id}>
                    {row.label} …{row.keyTail}
                  </option>
                ))}
              </select>
              <input
                aria-label={`${ROLE_TEXT[role].label} model`}
                list={listId}
                className={`${inputClass} font-mono`}
                disabled={choice === undefined}
                placeholder={choice === undefined ? "Uses the free chain" : "Model id"}
                value={choice?.model ?? ""}
                onChange={(event) => {
                  if (choice === undefined) return;
                  onChange({
                    ...roles,
                    [role]: [{ ...choice, model: event.target.value, effort: null }],
                  });
                }}
              />
              <datalist id={listId}>
                {suggestions.map((model) => (
                  <option key={model} value={model} />
                ))}
              </datalist>
            </div>
          </fieldset>
        );
      })}
    </div>
  );
}
