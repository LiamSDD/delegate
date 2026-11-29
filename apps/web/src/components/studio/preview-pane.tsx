"use client";

import type { FrameMessage, FrameSource, PreviewBundle } from "@delegate/studio";
import {
  ExternalLink,
  GitCompareArrows,
  Monitor,
  PencilLine,
  RotateCw,
  Smartphone,
  SquareDashedMousePointer,
  Tablet,
} from "lucide-react";
import { useId, type ReactNode } from "react";

import { cn } from "@/lib/utils";

import { PreviewFrame } from "../studio-preview/preview-frame";
import type { Highlight } from "./inspect-tabs";

export type DeviceWidth = "phone" | "tablet" | "desktop";

const WIDTHS: readonly { id: DeviceWidth; label: string; icon: typeof Monitor }[] = [
  { id: "desktop", label: "Desktop width", icon: Monitor },
  { id: "tablet", label: "Tablet width", icon: Tablet },
  { id: "phone", label: "Phone width", icon: Smartphone },
];

const FALLBACK_PAGES = [{ pageId: "home", path: "/", title: "Home", file: "index.html" }];

export function DeviceToggle({
  width,
  onWidth,
}: {
  width: DeviceWidth;
  onWidth: (width: DeviceWidth) => void;
}) {
  return (
    <div role="group" aria-label="Preview width" className="segmented shrink-0">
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
            className="tab h-7 w-8 justify-center px-0"
          >
            <Icon className="size-4" aria-hidden="true" />
          </button>
        );
      })}
    </div>
  );
}

export function PreviewControls({
  bundle,
  path,
  onPath,
  width,
  onWidth,
  onReload,
  openHref,
  versionNumber = null,
  className,
  widthsClassName,
  openClassName,
}: {
  bundle: PreviewBundle | null;
  path: string;
  onPath: (path: string) => void;
  width?: DeviceWidth;
  onWidth?: (width: DeviceWidth) => void;
  onReload: () => void;
  openHref: string | null;
  versionNumber?: number | null;
  className?: string;
  widthsClassName?: string;
  openClassName?: string;
}) {
  const pageSelectId = useId();
  return (
    <div className={cn("flex items-center gap-1", className)}>
      {width === undefined || onWidth === undefined ? null : (
        <div className={cn("mr-1 shrink-0", widthsClassName)}>
          <DeviceToggle width={width} onWidth={onWidth} />
        </div>
      )}
      <button
        type="button"
        onClick={onReload}
        disabled={bundle === null}
        aria-label="Reload the preview"
        title="Reload the preview"
        className="btn btn-ghost btn-sm btn-icon"
      >
        <RotateCw aria-hidden="true" />
      </button>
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
        className="field h-8 w-auto max-w-56 min-w-20 flex-1 truncate px-2.5 text-xs"
      >
        {(bundle?.pages ?? FALLBACK_PAGES).map((page) => (
          <option key={page.pageId} value={page.path}>
            {page.title} · {page.path}
          </option>
        ))}
      </select>
      {versionNumber === null ? null : <span className="badge shrink-0">v{versionNumber}</span>}
      {openHref === null ? null : (
        <span className={cn("shrink-0", openClassName)}>
          <a
            href={openHref}
            target="_blank"
            rel="noopener"
            aria-label="Open the preview in a new tab"
            title="Open the preview in a new tab"
            className="btn btn-ghost btn-sm btn-icon"
          >
            <ExternalLink aria-hidden="true" />
          </a>
        </span>
      )}
    </div>
  );
}

function ToolButton({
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
        pressed ? "bg-accent-soft text-accent hover:bg-accent-soft" : "btn-ghost",
      )}
    >
      {children}
    </button>
  );
}

export function PreviewPane({
  bundle,
  path,
  width,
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
  reloadKey = 0,
  footer,
  badge,
}: {
  bundle: PreviewBundle | null;
  path: string;
  width: DeviceWidth;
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
  reloadKey?: number;
  footer?: ReactNode;
  badge?: ReactNode;
}) {
  const source: FrameSource | null = bundle === null ? null : { mode: "preview", bundle };
  return (
    <div className="@container relative flex h-full min-h-0 flex-col">
      <h2 className="sr-only">Live preview</h2>
      {draftBar}
      {notices}
      <div className="relative flex min-h-0 flex-1 flex-col">
        <PreviewFrame
          key={reloadKey}
          source={source}
          path={path}
          width={width}
          selectable={selectMode}
          {...(highlight === null ? {} : { highlight })}
          onMessage={onMessage}
          errorBanner={footer === undefined}
          className="min-h-0 flex-1 rounded-none border-0"
        />
        {badge === undefined ? null : (
          <div className="pointer-events-none absolute top-3 left-1/2 z-20 -translate-x-1/2 animate-pop-in">
            {badge}
          </div>
        )}
        <div
          role="group"
          aria-label="Preview tools"
          className="popover absolute bottom-3 left-1/2 z-20 flex max-w-[calc(100%-1.5rem)] -translate-x-1/2 animate-pop-in items-center gap-0.5 p-1"
        >
          <ToolButton
            pressed={selectMode}
            onClick={() => {
              onSelectMode(!selectMode);
            }}
            title="Click a block in the preview to scope your next request to it"
          >
            <SquareDashedMousePointer aria-hidden="true" />
            Select
          </ToolButton>
          <ToolButton
            pressed={editing}
            disabled={editDisabled !== null && !editing}
            title={editDisabled ?? "Edit theme, order and text directly; no model is called"}
            onClick={() => {
              onEditing(!editing);
            }}
          >
            <PencilLine aria-hidden="true" />
            {editing ? "Done editing" : "Edit"}
          </ToolButton>
          <ToolButton
            pressed={false}
            onClick={onCompare}
            disabled={!canCompare}
            title="Compare two versions side by side"
          >
            <GitCompareArrows aria-hidden="true" />
            Compare
          </ToolButton>
        </div>
      </div>
      {footer}
    </div>
  );
}
