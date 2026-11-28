"use client";

import { type CatalogProvider } from "@delegate/runtime";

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
    <div className="flex flex-col gap-2">
      <label htmlFor="model-provider" className="text-sm font-medium text-text">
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
        <p className="text-xs text-text-muted">
          {current.freeTier.summary}
          {current.freeTier.dataUse === undefined ? null : ` ${current.freeTier.dataUse}`}
        </p>
      )}
      {current === undefined ? null : (
        <a
          href={current.docsUrl}
          target="_blank"
          rel="noreferrer"
          className="w-fit font-mono text-2xs text-text-subtle underline-offset-2 hover:text-text hover:underline"
        >
          Where to find your {current.name} key
        </a>
      )}
    </div>
  );
}
