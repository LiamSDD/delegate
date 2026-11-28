"use client";

import { ChevronDown } from "lucide-react";
import { useId, useState } from "react";

import type { HonestState } from "@/lib/studio/workbench-model";
import { cn } from "@/lib/utils";

import { Chip } from "../run/primitives";
import { StudioNotice } from "./notice";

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
}: {
  states: readonly HonestState[];
  versionNumber: number | null;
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
        className="flex w-full flex-wrap items-center gap-1.5 px-3 py-2 text-left hover:bg-surface-2/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-inset"
      >
        <span className="mr-1 font-mono text-2xs tracking-label text-text-subtle uppercase">
          About {versionNumber === null ? "this version" : `v${String(versionNumber)}`}
        </span>
        {states.map((state) => (
          <Chip key={state.key} tone={CHIP_TONE[state.tone]}>
            {chipLabel(state)}
          </Chip>
        ))}
        <span className="ml-auto inline-flex items-center gap-1 text-2xs text-text-muted">
          {open ? "Hide" : "Details"}
          <ChevronDown
            className={cn(
              "size-3 transition-transform motion-reduce:transition-none",
              open ? "rotate-180" : "",
            )}
            aria-hidden="true"
          />
        </span>
      </button>
      <ul id={panelId} hidden={shown.length === 0} className="flex flex-col gap-1.5 px-3 pb-2">
        {shown.map((state) => (
          <li key={state.key}>
            <StudioNotice compact tone={state.tone} title={state.title}>
              {state.body}
              {state.items === undefined ? null : (
                <ul className="mt-1 flex flex-col gap-0.5">
                  {state.items.map((item) => (
                    <li key={item.text}>
                      <span className="text-text">{item.text}</span>: {item.alternative}
                    </li>
                  ))}
                </ul>
              )}
            </StudioNotice>
          </li>
        ))}
      </ul>
    </div>
  );
}
