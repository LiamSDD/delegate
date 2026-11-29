"use client";

import { useSyncExternalStore } from "react";

import type { ThemePreference } from "@/lib/theme";
import { applyPreference, currentPreference } from "@/lib/theme-dom";
import { cn } from "@/lib/utils";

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
    <fieldset className="flex min-w-0 flex-col items-start gap-2">
      <legend className="sr-only">Colour theme</legend>
      <div className="inline-flex max-w-full flex-wrap gap-0.5 rounded-md border border-border bg-surface p-0.5">
        {CHOICES.map((choice) => {
          const selected = preference === choice.value;
          return (
            <label
              key={choice.value}
              className={cn(
                "inline-flex h-8 cursor-pointer items-center rounded-sm px-3 text-sm font-medium transition-colors has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-focus",
                selected ? "bg-surface-2 text-text" : "text-text-muted hover:text-text",
              )}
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
      <p className="field-hint">
        Stored in this browser only. It is not part of your workspace data.
      </p>
    </fieldset>
  );
}
