"use client";

import type { FrameMessage, FrameSource, PreviewBundle } from "@delegate/studio";
import { Monitor, Smartphone, Tablet } from "lucide-react";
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
        "btn btn-sm px-2.5",
        pressed
          ? "border-accent/30 bg-accent-soft text-accent hover:bg-accent-soft"
          : "btn-secondary",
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
    <div className="@container flex h-full min-h-0 flex-col">
      <div className="flex flex-wrap items-center gap-2 border-b border-border px-2.5 py-2 @md:px-3">
        <h2 className="sr-only">Live preview</h2>
        <span className="flex min-w-0 flex-1 items-center gap-2 @lg:flex-none">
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
            className="field h-8 w-auto min-w-0 flex-1 px-2 text-xs @lg:max-w-52 @lg:flex-none"
          >
            {(
              bundle?.pages ?? [{ pageId: "home", path: "/", title: "Home", file: "index.html" }]
            ).map((page) => (
              <option key={page.pageId} value={page.path}>
                {page.title} · {page.path}
              </option>
            ))}
          </select>
          {versionNumber === null ? null : <span className="badge shrink-0">v{versionNumber}</span>}
        </span>
        <div role="group" aria-label="Preview width" className="segmented">
          {WIDTHS.map((option) => {
            const Icon = option.icon;
            const active = width === option.id;
            return (
              <button
                key={option.id}
                type="button"
                aria-pressed={active}
                aria-label={option.label}
                title={option.label}
                data-state={active ? "active" : undefined}
                onClick={() => {
                  onWidth(option.id);
                }}
                className="tab h-6.5 w-8 justify-center px-0"
              >
                <Icon className="size-4" aria-hidden="true" />
              </button>
            );
          })}
        </div>
        <span className="ml-auto flex flex-wrap items-center gap-1.5">
          <Toggle
            pressed={selectMode}
            onClick={() => {
              onSelectMode(!selectMode);
            }}
            title="Click a block in the preview to scope your next request to it"
          >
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
            {editing ? "Done editing" : "Edit"}
          </Toggle>
          <Toggle
            pressed={false}
            onClick={onCompare}
            disabled={!canCompare}
            title="Compare two versions side by side"
          >
            Compare
          </Toggle>
        </span>
      </div>
      {draftBar}
      {notices}
      <div className="flex min-h-0 flex-1 justify-center overflow-auto bg-surface-2 p-2 @md:p-3">
        <div
          className={cn(
            "flex h-full min-h-96 w-full flex-col overflow-hidden rounded-lg border border-border bg-surface shadow-sm transition-[max-width] duration-250 motion-reduce:transition-none",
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
            className="flex-1 rounded-none border-0"
          />
        </div>
      </div>
    </div>
  );
}
