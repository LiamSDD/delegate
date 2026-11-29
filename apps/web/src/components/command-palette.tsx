"use client";

import {
  ArrowRight,
  BookOpen,
  Code,
  Contrast,
  MessageSquarePlus,
  MessagesSquare,
  Plus,
  Search,
} from "lucide-react";
import { usePathname, useRouter } from "next/navigation";
import {
  createContext,
  type KeyboardEvent,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";

import { Kbd } from "@/components/kbd";
import { useModifierLabel } from "@/components/platform";
import {
  AGENT_COMMAND_EVENT,
  COMMANDS,
  commandsFor,
  type CommandDefinition,
  type CommandId,
  filterCommands,
  moveIndex,
} from "@/lib/commands";
import { NEW_RUN_HREF } from "@/lib/runs/new-run";
import { toggleTheme } from "@/lib/theme-dom";
import { cn } from "@/lib/utils";

export const MISSION_INPUT_ID = "mission-input";

interface PaletteContextValue {
  open: () => void;
}

const PaletteContext = createContext<PaletteContextValue | null>(null);

export function useCommandPalette(): PaletteContextValue {
  const value = useContext(PaletteContext);
  if (value === null)
    throw new Error("useCommandPalette must be used inside CommandPaletteProvider");
  return value;
}

const ICONS: Record<CommandId, typeof Plus> = {
  "new-run": Plus,
  "toggle-theme": Contrast,
  "go-runs": ArrowRight,
  "go-agents": ArrowRight,
  "agent-focus": MessagesSquare,
  "agent-reset": MessageSquarePlus,
  "agent-copy-embed": Code,
  "go-control": ArrowRight,
  "go-evals": ArrowRight,
  "go-settings": ArrowRight,
  "open-docs": BookOpen,
  "go-studio": ArrowRight,
  "go-projects": ArrowRight,
  "new-project": Plus,
};

export function CommandPaletteProvider({ children }: { children: ReactNode }) {
  const [isOpen, setIsOpen] = useState(false);
  const open = useCallback(() => {
    setIsOpen(true);
  }, []);
  const close = useCallback(() => {
    setIsOpen(false);
  }, []);
  const value = useMemo(() => ({ open }), [open]);

  useEffect(() => {
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setIsOpen((current) => !current);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
    };
  }, []);

  return (
    <PaletteContext.Provider value={value}>
      {children}
      {isOpen ? <CommandDialog onClose={close} /> : null}
    </PaletteContext.Provider>
  );
}

function CommandDialog({ onClose }: { onClose: () => void }) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const router = useRouter();
  const pathname = usePathname();
  const listId = useId();
  const titleId = useId();
  const optionId = (id: CommandId) => `${listId}-${id}`;

  const results = filterCommands(commandsFor(COMMANDS, pathname), query);
  const activeIndex = Math.min(active, Math.max(results.length - 1, 0));
  const activeCommand = results[activeIndex];

  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog === null) return;
    const previouslyFocused =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    dialog.showModal();
    inputRef.current?.focus();
    return () => {
      dialog.close();
      previouslyFocused?.focus();
    };
  }, []);

  const run = (command: CommandDefinition) => {
    onClose();
    switch (command.id) {
      case "new-run": {
        const input = document.getElementById(MISSION_INPUT_ID);
        if (input === null) router.push(NEW_RUN_HREF);
        else requestAnimationFrame(() => input.focus());
        return;
      }
      case "toggle-theme":
        toggleTheme();
        return;
      case "agent-focus":
      case "agent-reset":
      case "agent-copy-embed":
        requestAnimationFrame(() =>
          window.dispatchEvent(new CustomEvent(AGENT_COMMAND_EVENT, { detail: command.id })),
        );
        return;
      default:
        if (command.href !== undefined) router.push(command.href);
    }
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    switch (event.key) {
      case "ArrowDown":
        event.preventDefault();
        setActive(moveIndex(activeIndex, 1, results.length));
        return;
      case "ArrowUp":
        event.preventDefault();
        setActive(moveIndex(activeIndex, -1, results.length));
        return;
      case "Home":
        event.preventDefault();
        setActive(0);
        return;
      case "End":
        event.preventDefault();
        setActive(Math.max(results.length - 1, 0));
        return;
      case "Enter":
        event.preventDefault();
        if (activeCommand !== undefined) run(activeCommand);
        return;
      case "Tab":
        event.preventDefault();
        return;
    }
  };

  let lastGroup: CommandDefinition["group"] | null = null;

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
      className="dialog fixed inset-x-0 top-[clamp(1rem,12vh,8rem)] bottom-auto m-0 mx-auto flex h-fit max-h-[calc(100dvh-2rem)] w-[min(40rem,calc(100vw-2rem))] max-w-none flex-col overflow-hidden p-0 text-text backdrop:bg-overlay open:animate-pop-in"
    >
      <h2 id={titleId} className="sr-only">
        Command palette
      </h2>
      <div className="flex h-14 shrink-0 items-center gap-3 border-b border-border px-4 sm:px-5">
        <Search className="size-5 shrink-0 text-text-subtle" strokeWidth={1.5} aria-hidden="true" />
        <input
          ref={inputRef}
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setActive(0);
          }}
          onKeyDown={onKeyDown}
          role="combobox"
          aria-expanded="true"
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={
            activeCommand === undefined ? undefined : optionId(activeCommand.id)
          }
          aria-label="Search commands"
          placeholder="Type a command"
          autoComplete="off"
          spellCheck={false}
          className="h-full min-w-0 flex-1 bg-transparent text-md text-text outline-none placeholder:text-text-subtle focus-visible:outline-none"
        />
        <Kbd className="shrink-0">esc</Kbd>
      </div>
      <ul
        id={listId}
        role="listbox"
        aria-label="Commands"
        className="max-h-[min(24rem,60dvh)] min-h-0 overflow-y-auto overscroll-contain p-2"
      >
        {results.length === 0 ? (
          <li
            role="presentation"
            className="flex flex-col items-center gap-1 px-3 py-10 text-center text-sm text-text-muted"
          >
            <Search className="mb-1 size-5 text-text-subtle" strokeWidth={1.5} aria-hidden="true" />
            <span className="min-w-0 break-words">
              No commands match <span className="font-medium text-text">{query.trim()}</span>
            </span>
          </li>
        ) : (
          results.map((command, index) => {
            const Icon = ICONS[command.id];
            const showGroup = command.group !== lastGroup;
            lastGroup = command.group;
            const selected = index === activeIndex;
            return (
              <li key={command.id} role="presentation">
                {showGroup ? (
                  <div
                    role="presentation"
                    className={cn(
                      "px-2.5 pb-1.5 text-xs font-medium text-text-subtle",
                      index === 0 ? "pt-1" : "pt-3",
                    )}
                  >
                    {command.group}
                  </div>
                ) : null}
                <div
                  id={optionId(command.id)}
                  role="option"
                  aria-selected={selected}
                  onMouseMove={() => {
                    if (!selected) setActive(index);
                  }}
                  onClick={() => {
                    run(command);
                  }}
                  className={cn(
                    "menu-item min-h-10 gap-3 px-2.5",
                    selected ? null : "text-text-muted",
                  )}
                >
                  <Icon
                    className={cn(
                      "size-4 shrink-0 transition-colors",
                      selected ? "text-text" : "text-text-subtle",
                    )}
                    strokeWidth={1.5}
                    aria-hidden="true"
                  />
                  <span className="min-w-0 flex-1 truncate">{command.label}</span>
                  {selected ? (
                    <span aria-hidden="true" className="inline-flex shrink-0">
                      <Kbd>↵</Kbd>
                    </span>
                  ) : null}
                </div>
              </li>
            );
          })
        )}
      </ul>
      <div className="flex h-10 shrink-0 items-center gap-4 border-t border-border bg-surface-2/60 px-4 text-xs text-text-subtle sm:px-5">
        <span className="flex items-center gap-1.5">
          <Kbd>↑</Kbd>
          <Kbd>↓</Kbd>
          navigate
        </span>
        <span className="flex items-center gap-1.5">
          <Kbd>↵</Kbd>
          run
        </span>
      </div>
    </dialog>
  );
}

export function CommandPaletteButton() {
  const { open } = useCommandPalette();
  const modifier = useModifierLabel();
  return (
    <button
      type="button"
      onClick={open}
      aria-label="Open command palette"
      aria-keyshortcuts="Meta+K Control+K"
      className="btn btn-secondary btn-sm w-8 gap-2 px-0 text-text-muted hover:text-text sm:w-auto sm:pr-1.5 sm:pl-3"
    >
      <Search strokeWidth={1.5} aria-hidden="true" />
      <span className="hidden sm:inline">Jump to</span>
      <span className="hidden items-center gap-0.5 sm:flex" aria-hidden="true">
        <Kbd>{modifier}</Kbd>
        <Kbd>K</Kbd>
      </span>
    </button>
  );
}
