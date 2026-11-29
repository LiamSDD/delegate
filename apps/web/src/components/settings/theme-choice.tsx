"use client";

import { useSyncExternalStore } from "react";

import type { ThemePreference } from "@/lib/theme";
import { applyPreference, currentPreference } from "@/lib/theme-dom";

const CHOICES: readonly { value: ThemePreference; label: string }[] = [
  { value: "system", label: "Match the system" },
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
];

function subscribe(onChange: () => void): () => void {
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["data-theme", "data-theme-preference"],
  });
  return () => {
    observer.disconnect();
  };
}

function serverSnapshot(): null {
  return null;
}

export function ThemeChoice() {
  const preference = useSyncExternalStore(subscribe, currentPreference, serverSnapshot);
  return (
    <fieldset className="min-w-0 max-w-full">
      <legend className="sr-only">Colour theme</legend>
      <div className="segmented max-w-full flex-wrap">
        {CHOICES.map((choice) => {
          const selected = preference === choice.value;
          return (
            <label
              key={choice.value}
              data-state={selected ? "active" : undefined}
              className="tab relative cursor-pointer has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-focus"
            >
              <input
                type="radio"
                name="theme"
                value={choice.value}
                checked={selected}
                onChange={() => {
                  applyPreference(choice.value);
                }}
                className="sr-only"
              />
              {choice.label}
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}
