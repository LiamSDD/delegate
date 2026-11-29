"use client";

import { useRef, type KeyboardEvent, type ReactNode } from "react";

import { cn } from "@/lib/utils";

export interface TabItem<T extends string> {
  id: T;
  label: string;
  badge?: ReactNode;
}

export function tabId(group: string, id: string): string {
  return `${group}-tab-${id}`;
}

export function panelId(group: string, id: string): string {
  return `${group}-panel-${id}`;
}

export function StudioTabs<T extends string>({
  group,
  label,
  items,
  active,
  onChange,
  className,
  size = "md",
}: {
  group: string;
  label: string;
  items: readonly TabItem<T>[];
  active: T;
  onChange: (id: T) => void;
  className?: string;
  size?: "sm" | "md";
}) {
  const refs = useRef<Record<string, HTMLButtonElement | null>>({});
  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const delta =
      event.key === "ArrowRight"
        ? 1
        : event.key === "ArrowLeft"
          ? -1
          : event.key === "Home"
            ? -index
            : event.key === "End"
              ? items.length - 1 - index
              : 0;
    if (delta === 0) return;
    event.preventDefault();
    const next = items[(index + delta + items.length) % items.length];
    if (next === undefined) return;
    onChange(next.id);
    refs.current[next.id]?.focus();
  };
  return (
    <div
      role="tablist"
      aria-label={label}
      className={cn(
        "flex min-w-0 items-center gap-1 overflow-x-auto [scrollbar-width:thin]",
        className,
      )}
    >
      {items.map((item, index) => {
        const selected = item.id === active;
        return (
          <button
            key={item.id}
            ref={(node) => {
              refs.current[item.id] = node;
            }}
            id={tabId(group, item.id)}
            type="button"
            role="tab"
            aria-selected={selected}
            aria-controls={panelId(group, item.id)}
            tabIndex={selected ? 0 : -1}
            onClick={() => {
              onChange(item.id);
            }}
            onKeyDown={(event) => {
              onKeyDown(event, index);
            }}
            className={cn(
              "tab shrink-0 focus-visible:-outline-offset-2",
              size === "sm" ? "h-7 px-2 text-xs" : "",
            )}
          >
            {item.label}
            {item.badge}
          </button>
        );
      })}
    </div>
  );
}

export function StudioTabPanel({
  group,
  id,
  active,
  children,
  className,
}: {
  group: string;
  id: string;
  active: boolean;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div
      role="tabpanel"
      id={panelId(group, id)}
      aria-labelledby={tabId(group, id)}
      hidden={!active}
      tabIndex={0}
      className={cn("focus-visible:outline-none", className)}
    >
      {active ? children : null}
    </div>
  );
}
