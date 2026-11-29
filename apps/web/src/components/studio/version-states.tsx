"use client";

import { ChevronDown } from "lucide-react";
import { useId, useState, type ReactNode } from "react";

import type { HonestState } from "@/lib/studio/workbench-model";
import { cn } from "@/lib/utils";

import { badgeClass, StudioNotice } from "./notice";

const CHIP_TONE = { neutral: "neutral", warning: "warning", danger: "danger" } as const;

function chipLabel(state: HonestState): string {
  if (state.key === "out_of_scope") {
    const count = state.items?.length ?? 0;
    return `${String(count)} request${count === 1 ? "" : "s"} not built`;
  }
  return state.title;
}

export function VersionStates({
  states,
  versionNumber,
  outOfScopeAction,
}: {
  states: readonly HonestState[];
  versionNumber: number | null;
  outOfScopeAction?: ReactNode;
}) {
  const urgent = states.some((state) => state.tone === "danger");
  const [open, setOpen] = useState(false);
  const panelId = useId();
  if (states.length === 0) return null;
  const shown = open ? states : urgent ? states.filter((state) => state.tone === "danger") : [];
  return (
    <div className="border-b border-border">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => {
          setOpen(!open);
        }}
        className="flex w-full flex-wrap items-center gap-1.5 px-4 py-2.5 text-left transition-colors hover:bg-surface-2/60 focus-visible:-outline-offset-2"
      >
        <span className="eyebrow mr-0.5">
          About {versionNumber === null ? "this version" : `v${String(versionNumber)}`}
        </span>
        {states.map((state) => (
          <span key={state.key} className={badgeClass(CHIP_TONE[state.tone])}>
            {chipLabel(state)}
          </span>
        ))}
        <span className="ml-auto inline-flex shrink-0 items-center gap-1 text-xs font-medium text-text-muted">
          {open ? "Hide" : "Details"}
          <ChevronDown
            className={cn(
              "size-3.5 transition-transform motion-reduce:transition-none",
              open ? "rotate-180" : "",
            )}
            aria-hidden="true"
          />
        </span>
      </button>
      <ul
        id={panelId}
        hidden={shown.length === 0}
        className="stagger flex flex-col gap-2 px-4 pb-3.5"
      >
        {shown.map((state) => (
          <li key={state.key}>
            <StudioNotice compact tone={state.tone} title={state.title}>
              {state.body}
              {state.items === undefined ? null : (
                <ul className="mt-1 flex flex-col gap-1">
                  {state.items.map((item) => (
                    <li key={item.text}>
                      <span className="text-text">{item.text}</span>: {item.alternative}
                    </li>
                  ))}
                </ul>
              )}
              {state.key === "out_of_scope" && outOfScopeAction !== undefined ? (
                <div className="mt-2">{outOfScopeAction}</div>
              ) : null}
            </StudioNotice>
          </li>
        ))}
      </ul>
    </div>
  );
}
