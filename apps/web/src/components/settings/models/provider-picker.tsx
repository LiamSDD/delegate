"use client";

import { type CatalogProvider } from "@delegate/runtime/catalog";

import { inputClass } from "./shared";

export function ProviderPicker({
  providers,
  value,
  onChange,
}: {
  providers: readonly CatalogProvider[];
  value: string;
  onChange: (id: string) => void;
}) {
  const current = providers.find((provider) => provider.id === value);
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <label htmlFor="model-provider" className="field-label">
        Provider
      </label>
      <select
        id="model-provider"
        className={inputClass}
        value={value}
        onChange={(event) => {
          onChange(event.target.value);
        }}
      >
        {providers.map((provider) => (
          <option key={provider.id} value={provider.id}>
            {provider.name}
          </option>
        ))}
      </select>
      {current?.freeTier === undefined ? null : (
        <p className="field-hint">
          {current.freeTier.summary}
          {current.freeTier.dataUse === undefined ? null : ` ${current.freeTier.dataUse}`}
        </p>
      )}
      {current === undefined ? null : (
        <a href={current.docsUrl} target="_blank" rel="noreferrer" className="link w-fit text-xs">
          Where to find your {current.name} key
        </a>
      )}
    </div>
  );
}
