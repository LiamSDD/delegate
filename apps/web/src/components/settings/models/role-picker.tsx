"use client";

import {
  catalogProvider,
  loadProviderCatalog,
  MODEL_ROLES,
  type ModelRole,
} from "@delegate/runtime/catalog";

import { MODELS_COPY, modelSuggestions, withModel, type RoleEntry } from "@/lib/models-settings";

import { SettingsBody, settingsList, settingsRow } from "../section";

import { type CredentialRow } from "./credential-list";
import { inputClass } from "./shared";

export type RoleChoice = Record<ModelRole, RoleEntry[]>;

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
    <>
      <SettingsBody>
        <p className="field-hint">{MODELS_COPY.anyModel}</p>
      </SettingsBody>
      <div className={`stagger ${settingsList}`}>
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
            <fieldset key={role} className={settingsRow}>
              <legend className="sr-only">{ROLE_TEXT[role].label}</legend>
              <div className="grid min-w-0 grid-cols-1 gap-3 @2xl:grid-cols-[12rem_minmax(0,1fr)] @2xl:items-center @2xl:gap-6">
                <div className="flex min-w-0 flex-col gap-0.5">
                  <p aria-hidden="true" className="title-card">
                    {ROLE_TEXT[role].label}
                  </p>
                  <p className="field-hint">{ROLE_TEXT[role].help}</p>
                </div>
                <div className="grid min-w-0 grid-cols-1 gap-2 @md:grid-cols-2">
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
                        [role]: [withModel(choice, event.target.value)],
                      });
                    }}
                  />
                  <datalist id={listId}>
                    {suggestions.map((model) => (
                      <option key={model} value={model} />
                    ))}
                  </datalist>
                </div>
              </div>
            </fieldset>
          );
        })}
      </div>
    </>
  );
}
