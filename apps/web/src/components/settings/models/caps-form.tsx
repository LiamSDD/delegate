"use client";

import { MODELS_COPY } from "@/lib/models-settings";

import { inputClass } from "./shared";

export interface CapsValue {
  fallbackToFree: boolean;
  useFreeModels: boolean;
  runCapUsd: number;
  monthCapUsd: number;
  unpricedTokenCap: number;
}

function Toggle({
  id,
  label,
  checked,
  onChange,
}: {
  id: string;
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label htmlFor={id} className="flex items-start gap-3 text-sm text-text">
      <input
        id={id}
        type="checkbox"
        className="mt-0.5 size-4 accent-current"
        checked={checked}
        onChange={(event) => {
          onChange(event.target.checked);
        }}
      />
      <span>{label}</span>
    </label>
  );
}

function NumberField({
  id,
  label,
  unit,
  value,
  min,
  max,
  step,
  onChange,
}: {
  id: string;
  label: string;
  unit: string;
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (value: number) => void;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-sm text-text">
        {label}
      </label>
      <div className="flex items-center gap-2">
        <input
          id={id}
          type="number"
          inputMode="decimal"
          min={min}
          max={max}
          step={step}
          className={`${inputClass} max-w-40 font-mono`}
          value={Number.isFinite(value) ? value : ""}
          onChange={(event) => {
            onChange(event.target.valueAsNumber);
          }}
        />
        <span className="font-mono text-2xs text-text-subtle">{unit}</span>
      </div>
    </div>
  );
}

export function CapsForm({
  value,
  monthSpentUsd,
  onChange,
}: {
  value: CapsValue;
  monthSpentUsd: number;
  onChange: (value: CapsValue) => void;
}) {
  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col gap-3">
        <Toggle
          id="use-free-models"
          label={MODELS_COPY.useFree}
          checked={value.useFreeModels}
          onChange={(useFreeModels) => {
            onChange({ ...value, useFreeModels });
          }}
        />
        <Toggle
          id="fallback-to-free"
          label={MODELS_COPY.fallback}
          checked={value.fallbackToFree}
          onChange={(fallbackToFree) => {
            onChange({ ...value, fallbackToFree });
          }}
        />
      </div>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <NumberField
          id="run-cap"
          label={MODELS_COPY.runCap}
          unit="USD"
          value={value.runCapUsd}
          min={0.1}
          max={500}
          step={0.1}
          onChange={(runCapUsd) => {
            onChange({ ...value, runCapUsd });
          }}
        />
        <NumberField
          id="month-cap"
          label={MODELS_COPY.monthCap}
          unit="USD"
          value={value.monthCapUsd}
          min={1}
          max={5000}
          step={1}
          onChange={(monthCapUsd) => {
            onChange({ ...value, monthCapUsd });
          }}
        />
        <NumberField
          id="token-cap"
          label={MODELS_COPY.tokenCap}
          unit="tokens"
          value={value.unpricedTokenCap}
          min={10_000}
          max={2_000_000}
          step={10_000}
          onChange={(unpricedTokenCap) => {
            onChange({ ...value, unpricedTokenCap });
          }}
        />
      </div>
      <p className="font-mono text-2xs text-text-subtle">
        Spent this month on your keys: ${monthSpentUsd.toFixed(2)}. Costs use each provider&apos;s
        list price per million tokens; models without a known price run under the token limit.
      </p>
    </div>
  );
}
