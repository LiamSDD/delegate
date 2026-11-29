"use client";

import { type StudioPromptMode } from "@delegate/studio";
import { Check } from "lucide-react";
import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent,
  type ReactNode,
} from "react";

import { settingsClient } from "@/lib/studio/settings-client";
import { cn } from "@/lib/utils";

import { useStudioChat, useStudioPlan, useWorkspaceSkills } from "./prompt-modes";

export function useBookmarks(projectId: string) {
  const [bookmarks, setBookmarks] = useState<ReadonlyMap<string, string>>(new Map());
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    void settingsClient.bookmarks(projectId).then((result) => {
      if (cancelled || !result.ok) return;
      setBookmarks(new Map(result.data.bookmarks.map((entry) => [entry.versionId, entry.name])));
    });
    return () => {
      cancelled = true;
    };
  }, [projectId]);
  const onBookmark = useCallback(
    (versionId: string, name: string | null) => {
      setError(null);
      setBookmarks((current) => {
        const next = new Map(current);
        if (name === null) next.delete(versionId);
        else next.set(versionId, name);
        return next;
      });
      const done =
        name === null
          ? settingsClient.removeBookmark(projectId, versionId)
          : settingsClient.setBookmark(projectId, versionId, name);
      void done.then((result) => {
        if (result.ok) return;
        setError(result.message);
        void settingsClient.bookmarks(projectId).then((reloaded) => {
          if (reloaded.ok)
            setBookmarks(
              new Map(reloaded.data.bookmarks.map((entry) => [entry.versionId, entry.name])),
            );
        });
      });
    },
    [projectId],
  );
  return { bookmarks, onBookmark, error };
}

export function useWorkbenchExtras(projectId: string) {
  const [mode, setMode] = useState<StudioPromptMode>("build");
  const chat = useStudioChat(projectId);
  const plan = useStudioPlan(projectId);
  const skills = useWorkspaceSkills();
  const bookmarks = useBookmarks(projectId);
  return { mode, setMode, chat, plan, skills, bookmarks };
}

export function useMediaQuery(query: string): boolean {
  const subscribe = useCallback(
    (onChange: () => void) => {
      const list = window.matchMedia(query);
      list.addEventListener("change", onChange);
      return () => {
        list.removeEventListener("change", onChange);
      };
    },
    [query],
  );
  return useSyncExternalStore(
    subscribe,
    () => window.matchMedia(query).matches,
    () => false,
  );
}

export const EDITOR_LAYOUT_KEY = "delegate-editor-layout";
export const EDITOR_PANELS = { chat: "editor-chat", main: "editor-main" } as const;
export const CHAT_DEFAULT = 32;

export type EditorLayout = Record<string, number>;

export function readEditorLayout(): EditorLayout | undefined {
  try {
    const raw = window.localStorage.getItem(EDITOR_LAYOUT_KEY);
    if (raw === null) return undefined;
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) return undefined;
    const chat = (parsed as Record<string, unknown>)[EDITOR_PANELS.chat];
    const main = (parsed as Record<string, unknown>)[EDITOR_PANELS.main];
    if (typeof chat !== "number" || typeof main !== "number") return undefined;
    if (!Number.isFinite(chat) || !Number.isFinite(main) || chat < 0 || main <= 0) return undefined;
    return { [EDITOR_PANELS.chat]: chat, [EDITOR_PANELS.main]: main };
  } catch {
    return undefined;
  }
}

export function saveEditorLayout(layout: EditorLayout): void {
  try {
    window.localStorage.setItem(EDITOR_LAYOUT_KEY, JSON.stringify(layout));
  } catch {
    return;
  }
}

const ITEMS = '[role^="menuitem"]:not([aria-disabled="true"])';

export function Menu({
  label,
  trigger,
  triggerClassName,
  triggerLabel,
  triggerTitle,
  align = "start",
  side = "bottom",
  className,
  panelClassName,
  children,
}: {
  label: string;
  trigger: ReactNode;
  triggerClassName: string;
  triggerLabel?: string;
  triggerTitle?: string;
  align?: "start" | "end";
  side?: "top" | "bottom";
  className?: string;
  panelClassName?: string;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const id = useId();

  useEffect(() => {
    if (!open) return;
    const node = panel.current;
    const items = node === null ? [] : [...node.querySelectorAll<HTMLElement>(ITEMS)];
    (items.find((item) => item.getAttribute("aria-checked") === "true") ?? items[0])?.focus();
    const onPointer = (event: PointerEvent) => {
      if (event.target instanceof Node && root.current?.contains(event.target) === true) return;
      setOpen(false);
    };
    const onBlur = () => {
      setOpen(false);
    };
    document.addEventListener("pointerdown", onPointer);
    window.addEventListener("blur", onBlur);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      window.removeEventListener("blur", onBlur);
    };
  }, [open]);

  const close = (refocus: boolean) => {
    setOpen(false);
    if (refocus) button.current?.focus();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const node = panel.current;
    if (node === null) return;
    if (event.key === "Escape") {
      event.preventDefault();
      close(true);
      return;
    }
    if (event.key === "Tab") {
      close(false);
      return;
    }
    const items = [...node.querySelectorAll<HTMLElement>(ITEMS)];
    if (items.length === 0) return;
    const index = items.findIndex((item) => item === document.activeElement);
    const next =
      event.key === "ArrowDown"
        ? (index + 1) % items.length
        : event.key === "ArrowUp"
          ? (index - 1 + items.length) % items.length
          : event.key === "Home"
            ? 0
            : event.key === "End"
              ? items.length - 1
              : null;
    if (next === null) return;
    event.preventDefault();
    items[next]?.focus();
  };

  return (
    <div ref={root} className={cn("relative", className)}>
      <button
        ref={button}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        aria-label={triggerLabel}
        title={triggerTitle ?? triggerLabel}
        onClick={() => {
          setOpen((current) => !current);
        }}
        onKeyDown={(event) => {
          if (event.key !== "ArrowDown" || open) return;
          event.preventDefault();
          setOpen(true);
        }}
        className={triggerClassName}
      >
        {trigger}
      </button>
      {open ? (
        <div
          ref={panel}
          id={id}
          role="menu"
          aria-label={label}
          onKeyDown={onKeyDown}
          onClick={(event) => {
            if (!(event.target instanceof Element)) return;
            const item = event.target.closest('[role^="menuitem"]');
            if (item !== null && item.getAttribute("aria-disabled") !== "true") close(true);
          }}
          className={cn(
            "popover absolute z-50 flex w-64 max-w-[calc(100vw-1.5rem)] animate-pop-in flex-col",
            side === "top" ? "bottom-full mb-1.5" : "top-full mt-1.5",
            align === "end"
              ? side === "top"
                ? "right-0 origin-bottom-right"
                : "right-0 origin-top-right"
              : side === "top"
                ? "left-0 origin-bottom-left"
                : "left-0 origin-top-left",
            panelClassName,
          )}
        >
          {children}
        </div>
      ) : null}
    </div>
  );
}

const ITEM_CLASS =
  "menu-item min-h-9 gap-2.5 outline-none select-none focus-visible:bg-surface-2 aria-disabled:hover:bg-transparent [&>svg]:size-4 [&>svg]:shrink-0 [&>svg]:text-text-subtle";

export function MenuAction({
  icon,
  children,
  detail,
  onSelect,
  disabled = false,
  tone = "neutral",
}: {
  icon?: ReactNode;
  children: ReactNode;
  detail?: ReactNode;
  onSelect: () => void;
  disabled?: boolean;
  tone?: "neutral" | "danger";
}) {
  return (
    <button
      type="button"
      role="menuitem"
      tabIndex={-1}
      aria-disabled={disabled ? "true" : undefined}
      onClick={() => {
        if (!disabled) onSelect();
      }}
      className={cn(
        ITEM_CLASS,
        tone === "danger" ? "text-danger hover:bg-danger-soft [&>svg]:text-danger" : "",
      )}
    >
      {icon}
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate">{children}</span>
        {detail === undefined ? null : (
          <span className="truncate text-xs text-text-subtle">{detail}</span>
        )}
      </span>
    </button>
  );
}

export function MenuChoice({
  checked,
  icon,
  children,
  detail,
  aside,
  onSelect,
}: {
  checked: boolean;
  icon?: ReactNode;
  children: ReactNode;
  detail?: ReactNode;
  aside?: ReactNode;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      role="menuitemradio"
      tabIndex={-1}
      aria-checked={checked}
      onClick={onSelect}
      className={cn(ITEM_CLASS, "items-start aria-checked:bg-surface-2 [&>svg:first-child]:mt-0.5")}
    >
      {icon}
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="flex min-w-0 items-center gap-2">
          <span className="truncate">{children}</span>
          {aside}
        </span>
        {detail === undefined ? null : (
          <span className="line-clamp-2 text-xs break-words text-text-subtle">{detail}</span>
        )}
      </span>
      <Check
        aria-hidden="true"
        className={cn("mt-0.5 size-4 shrink-0", checked ? "" : "invisible")}
      />
    </button>
  );
}

export function MenuSeparator() {
  return <div role="separator" className="-mx-1.25 my-1 h-px bg-border" />;
}
