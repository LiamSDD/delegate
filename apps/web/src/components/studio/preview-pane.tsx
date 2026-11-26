"use client";

import type { FrameMessage, FrameSource, PreviewBundle } from "@delegate/studio";
import { Columns2, Monitor, MousePointerClick, PencilLine, Smartphone, Tablet } from "lucide-react";
import { useId, type ReactNode } from "react";

import { cn } from "@/lib/utils";

import { PreviewFrame } from "../studio-preview/preview-frame";
import type { Highlight } from "./inspect-tabs";

export type DeviceWidth = "phone" | "tablet" | "desktop";

const WIDTHS: readonly { id: DeviceWidth; label: string; icon: typeof Monitor }[] = [
  { id: "phone", label: "Phone width", icon: Smartphone },
  { id: "tablet", label: "Tablet width", icon: Tablet },
  { id: "desktop", label: "Desktop width", icon: Monitor },
];

function Toggle({
  pressed,
  onClick,
  disabled,
  children,
  title,
}: {
  pressed: boolean;
  onClick: () => void;
  disabled?: boolean;
  children: ReactNode;
  title?: string;
}) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      onClick={onClick}
      disabled={disabled}
      title={title}
      className={cn(
        "inline-flex h-8 items-center gap-1.5 rounded-md border px-2.5 text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-60",
        pressed
          ? "border-accent bg-accent-soft text-accent"
          : "border-border bg-surface text-text hover:border-border-strong",
      )}
    >
      {children}
    </button>
  );
}

export function PreviewPane({
  bundle,
  versionNumber,
  path,
  onPath,
  width,
  onWidth,
  selectMode,
  onSelectMode,
  editing,
  onEditing,
  editDisabled,
  onCompare,
  canCompare,
  highlight,
  onMessage,
  notices,
  draftBar,
}: {
  bundle: PreviewBundle | null;
  versionNumber: number | null;
  path: string;
  onPath: (path: string) => void;
  width: DeviceWidth;
  onWidth: (width: DeviceWidth) => void;
  selectMode: boolean;
  onSelectMode: (on: boolean) => void;
  editing: boolean;
  onEditing: (on: boolean) => void;
  editDisabled: string | null;
  onCompare: () => void;
  canCompare: boolean;
  highlight: Highlight | null;
  onMessage: (message: FrameMessage) => void;
  notices: ReactNode;
  draftBar: ReactNode;
}) {
  const pageSelectId = useId();
  const source: FrameSource | null = bundle === null ? null : { mode: "preview", bundle };
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex flex-wrap items-center gap-2 border-b border-border px-3 py-2">
        <h2 className="sr-only">Live preview</h2>
        <span className="flex items-center gap-2">
          <label htmlFor={pageSelectId} className="sr-only">
            Page
          </label>
          <select
            id={pageSelectId}
            value={path}
            onChange={(event) => {
              onPath(event.target.value);
            }}
            disabled={bundle === null || bundle.pages.length === 0}
            className="h-8 max-w-[11rem] rounded-md border border-border bg-surface px-2 text-sm"
          >
            {(
              bundle?.pages ?? [{ pageId: "home", path: "/", title: "Home", file: "index.html" }]
            ).map((page) => (
              <option key={page.pageId} value={page.path}>
                {page.title} · {page.path}
              </option>
            ))}
          </select>
          {versionNumber === null ? null : (
            <span className="font-mono text-2xs text-text-subtle tabular">v{versionNumber}</span>
          )}
        </span>
        <div
          role="group"
          aria-label="Preview width"
          className="flex rounded-lg border border-border bg-surface-2 p-0.5"
        >
          {WIDTHS.map((option) => {
            const Icon = option.icon;
            return (
              <button
                key={option.id}
                type="button"
                aria-pressed={width === option.id}
                aria-label={option.label}
                title={option.label}
                onClick={() => {
                  onWidth(option.id);
                }}
                className={cn(
                  "inline-flex h-7 w-8 items-center justify-center rounded-md transition-colors",
                  width === option.id
                    ? "bg-surface text-text shadow-sm"
                    : "text-text-muted hover:text-text",
                )}
              >
                <Icon className="size-3.5" aria-hidden="true" />
              </button>
            );
          })}
        </div>
        <span className="ml-auto flex flex-wrap gap-2">
          <Toggle
            pressed={selectMode}
            onClick={() => {
              onSelectMode(!selectMode);
            }}
            title="Click a block in the preview to scope your next request to it"
          >
            <MousePointerClick className="size-3.5" aria-hidden="true" />
            Select
          </Toggle>
          <Toggle
            pressed={editing}
            disabled={editDisabled !== null && !editing}
            title={editDisabled ?? "Edit theme, order and text directly; no model is called"}
            onClick={() => {
              onEditing(!editing);
            }}
          >
            <PencilLine className="size-3.5" aria-hidden="true" />
            {editing ? "Done editing" : "Edit"}
          </Toggle>
          <Toggle
            pressed={false}
            onClick={onCompare}
            disabled={!canCompare}
            title="Compare two versions side by side"
          >
            <Columns2 className="size-3.5" aria-hidden="true" />
            Compare
          </Toggle>
        </span>
      </div>
      {draftBar}
      {notices}
      <div className="flex min-h-0 flex-1 justify-center overflow-auto bg-surface-2/60 p-3">
        <div
          className={cn(
            "flex h-full min-h-[24rem] w-full flex-col overflow-hidden rounded-lg border border-border bg-surface shadow-sm transition-[max-width] duration-300 motion-reduce:transition-none",
            width === "phone"
              ? "max-w-[390px]"
              : width === "tablet"
                ? "max-w-[768px]"
                : "max-w-full",
          )}
        >
          <PreviewFrame
            source={source}
            path={path}
            width={width}
            selectable={selectMode}
            {...(highlight === null ? {} : { highlight })}
            onMessage={onMessage}
          />
        </div>
      </div>
    </div>
  );
}
