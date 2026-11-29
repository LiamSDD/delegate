"use client";

import { useEffect, useRef, type KeyboardEvent, type ReactNode } from "react";

import { cn } from "@/lib/utils";

export interface TabItem<T extends string> {
  id: T;
  label: string;
  badge?: ReactNode;
  icon?: ReactNode;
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
  variant = "tablist",
  inactiveClassName,
  inactiveLabelClassName,
}: {
  group: string;
  label: string;
  items: readonly TabItem<T>[];
  active: T;
  onChange: (id: T) => void;
  className?: string;
  size?: "sm" | "md";
  variant?: "tablist" | "bare";
  inactiveClassName?: string;
  inactiveLabelClassName?: string;
}) {
  const refs = useRef<Record<string, HTMLButtonElement | null>>({});
  const listRef = useRef<HTMLDivElement>(null);
  const shown = useRef<T | null>(null);
  useEffect(() => {
    const previous = shown.current;
    shown.current = active;
    const list = listRef.current;
    const tab = refs.current[active];
    if (
      previous === null ||
      previous === active ||
      list === null ||
      tab === undefined ||
      tab === null
    )
      return;
    const track = list.getBoundingClientRect();
    const box = tab.getBoundingClientRect();
    if (box.left < track.left) list.scrollLeft -= track.left - box.left + 8;
    else if (box.right > track.right) list.scrollLeft += box.right - track.right + 8;
  }, [active]);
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
      ref={listRef}
      role="tablist"
      aria-label={label}
      className={cn(
        variant === "tablist"
          ? "tablist w-fit min-w-0 scroll-px-1"
          : "flex min-w-0 items-center gap-0.5",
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
            title={inactiveLabelClassName !== undefined && !selected ? item.label : undefined}
            onClick={() => {
              onChange(item.id);
            }}
            onKeyDown={(event) => {
              onKeyDown(event, index);
            }}
            className={cn(
              "tab relative focus-visible:-outline-offset-2 [&_svg]:size-4 [&_svg]:shrink-0",
              size === "sm" ? "h-7 px-2.5 text-xs" : "",
              selected ? "" : inactiveClassName,
            )}
          >
            {item.icon}
            <span className={selected ? undefined : inactiveLabelClassName}>{item.label}</span>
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
  keepMounted = false,
  label,
}: {
  group: string;
  id: string;
  active: boolean;
  children: ReactNode;
  className?: string;
  keepMounted?: boolean;
  label?: string;
}) {
  return (
    <div
      role="tabpanel"
      id={panelId(group, id)}
      aria-labelledby={tabId(group, id)}
      aria-label={label}
      hidden={!active}
      tabIndex={0}
      className={cn("animate-fade-in focus-visible:outline-none", className)}
    >
      {active || keepMounted ? children : null}
    </div>
  );
}
