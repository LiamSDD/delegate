"use client";

import {
  ArrowRight,
  BookOpen,
  Code,
  Contrast,
  Keyboard,
  LayoutGrid,
  ListChecks,
  type LucideIcon,
  MessageSquarePlus,
  MessagesSquare,
  Plus,
  Search,
  Settings,
  Users,
  Workflow,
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
import { requestJson } from "@/lib/client-request";
import {
  AGENT_COMMAND_EVENT,
  type CommandDefinition,
  type CommandIcon,
  docsCommands,
  EMPTY_PALETTE_CONTEXT,
  filterCommands,
  isTypingTarget,
  moveIndex,
  type PaletteContext,
  paletteCommands,
  shortcutGroups,
  workspaceCommands,
} from "@/lib/commands";
import { type SearchEntry, searchDocs } from "@/lib/docs/search";
import { loadSearchIndex } from "@/lib/docs/search-client";
import { NEW_RUN_HREF } from "@/lib/runs/new-run";
import { toggleTheme } from "@/lib/theme-dom";
import { cn } from "@/lib/utils";
import {
  WORKSPACE_SEARCH_PATH,
  WorkspaceSearchReplySchema,
  type WorkspaceSearchResult,
} from "@/lib/workspace-search";

export const MISSION_INPUT_ID = "mission-input";
const SEARCH_DEBOUNCE_MS = 150;
const DOCS_HITS = 5;

interface PaletteContextValue {
  open: () => void;
  openShortcuts: () => void;
}

const PaletteValue = createContext<PaletteContextValue | null>(null);

export function useCommandPalette(): PaletteContextValue {
  const value = useContext(PaletteValue);
  if (value === null)
    throw new Error("useCommandPalette must be used inside CommandPaletteProvider");
  return value;
}

const ICONS: Record<CommandIcon, LucideIcon> = {
  plus: Plus,
  contrast: Contrast,
  keyboard: Keyboard,
  arrow: ArrowRight,
  chat: MessagesSquare,
  "chat-new": MessageSquarePlus,
  code: Code,
  book: BookOpen,
  project: LayoutGrid,
  run: ListChecks,
  agent: Users,
  workflow: Workflow,
  settings: Settings,
};

type Surface = "palette" | "shortcuts" | null;

export function CommandPaletteProvider({
  children,
  context = EMPTY_PALETTE_CONTEXT,
}: {
  children: ReactNode;
  context?: PaletteContext;
}) {
  const [surface, setSurface] = useState<Surface>(null);
  const open = useCallback(() => {
    setSurface("palette");
  }, []);
  const openShortcuts = useCallback(() => {
    setSurface("shortcuts");
  }, []);
  const close = useCallback(() => {
    setSurface(null);
  }, []);
  const value = useMemo(() => ({ open, openShortcuts }), [open, openShortcuts]);

  useEffect(() => {
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setSurface((current) => (current === "palette" ? null : "palette"));
        return;
      }
      if (
        event.key === "?" &&
        !event.metaKey &&
        !event.ctrlKey &&
        !event.altKey &&
        !isTypingTarget(event.target)
      ) {
        event.preventDefault();
        setSurface((current) => current ?? "shortcuts");
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
    };
  }, []);

  return (
    <PaletteValue.Provider value={value}>
      {children}
      {surface === "palette" ? (
        <CommandDialog context={context} onClose={close} onShortcuts={openShortcuts} />
      ) : null}
      {surface === "shortcuts" ? <ShortcutsDialog onClose={close} /> : null}
    </PaletteValue.Provider>
  );
}

function useModalDialog() {
  const dialogRef = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog === null) return;
    const previouslyFocused =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    dialog.showModal();
    return () => {
      dialog.close();
      previouslyFocused?.focus();
    };
  }, []);
  return dialogRef;
}

type WorkspaceState =
  | { status: "ready"; query: string; results: readonly WorkspaceSearchResult[] }
  | { status: "failed"; query: string; message: string };

function useWorkspaceSearch(query: string): WorkspaceState & { pending: boolean } {
  const trimmed = query.trim();
  const [state, setState] = useState<WorkspaceState | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(
      () => {
        void requestJson(
          `${WORKSPACE_SEARCH_PATH}?q=${encodeURIComponent(trimmed)}`,
          WorkspaceSearchReplySchema,
          { signal: controller.signal },
        ).then((reply) => {
          if (controller.signal.aborted) return;
          setState(
            reply.ok
              ? { status: "ready", query: trimmed, results: reply.data.results }
              : { status: "failed", query: trimmed, message: reply.message },
          );
        });
      },
      trimmed === "" ? 0 : SEARCH_DEBOUNCE_MS,
    );
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [trimmed]);

  if (state === null) return { status: "ready", query: trimmed, results: [], pending: true };
  return { ...state, pending: state.query !== trimmed };
}

function useDocsIndex(wanted: boolean): readonly SearchEntry[] | null {
  const [entries, setEntries] = useState<readonly SearchEntry[] | null>(null);
  useEffect(() => {
    if (!wanted || entries !== null) return;
    let cancelled = false;
    loadSearchIndex().then(
      (loaded) => {
        if (!cancelled) setEntries(loaded);
      },
      () => {
        if (!cancelled) setEntries([]);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [wanted, entries]);
  return entries;
}

function CommandDialog({
  context,
  onClose,
  onShortcuts,
}: {
  context: PaletteContext;
  onClose: () => void;
  onShortcuts: () => void;
}) {
  const dialogRef = useModalDialog();
  const inputRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const router = useRouter();
  const pathname = usePathname();
  const listId = useId();
  const titleId = useId();
  const optionId = (index: number) => `${listId}-${String(index)}`;
  const searching = query.trim() !== "";
  const workspace = useWorkspaceSearch(query);
  const docsIndex = useDocsIndex(searching);

  const results = useMemo(() => {
    const workspaceResults = workspace.status === "failed" ? [] : workspace.results;
    const docs = searching && docsIndex !== null ? searchDocs(docsIndex, query, DOCS_HITS) : [];
    return filterCommands(
      [
        ...workspaceCommands(workspaceResults, !searching),
        ...paletteCommands(context, pathname),
        ...docsCommands(docs),
      ],
      query,
    );
  }, [workspace, searching, docsIndex, query, context, pathname]);

  const activeIndex = Math.min(active, Math.max(results.length - 1, 0));
  const activeCommand = results[activeIndex];

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  useEffect(() => {
    document.getElementById(optionId(activeIndex))?.scrollIntoView({ block: "nearest" });
  });

  const run = (command: CommandDefinition) => {
    switch (command.action) {
      case "new-run": {
        onClose();
        const input = document.getElementById(MISSION_INPUT_ID);
        if (input === null) router.push(NEW_RUN_HREF);
        else
          requestAnimationFrame(() => {
            input.focus();
          });
        return;
      }
      case "toggle-theme":
        onClose();
        toggleTheme();
        return;
      case "show-shortcuts":
        onShortcuts();
        return;
      case "agent-focus":
      case "agent-reset":
      case "agent-copy-embed": {
        onClose();
        const action = command.action;
        requestAnimationFrame(() =>
          window.dispatchEvent(new CustomEvent(AGENT_COMMAND_EVENT, { detail: action })),
        );
        return;
      }
      case undefined:
        onClose();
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

  const pending = workspace.pending;
  const groupStarts = results.map(
    (command, index) => index === 0 || results[index - 1]?.group !== command.group,
  );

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
        Search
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
          aria-activedescendant={activeCommand === undefined ? undefined : optionId(activeIndex)}
          aria-label="Search projects, runs, agents, settings and docs"
          placeholder="Search projects, runs, agents, settings and docs"
          autoComplete="off"
          spellCheck={false}
          maxLength={120}
          className="h-full min-w-0 flex-1 bg-transparent text-md text-text outline-none placeholder:text-text-subtle focus-visible:outline-none"
        />
        <Kbd className="shrink-0">esc</Kbd>
      </div>
      <ul
        id={listId}
        role="listbox"
        aria-label="Results"
        aria-busy={pending ? "true" : undefined}
        className="max-h-[min(26rem,60dvh)] min-h-0 overflow-y-auto overscroll-contain p-2"
      >
        {results.map((command, index) => {
          const Icon = ICONS[command.icon];
          const showGroup = groupStarts[index] === true;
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
                id={optionId(index)}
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
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate">{command.label}</span>
                  {command.detail === undefined ? null : (
                    <span className="truncate text-xs text-text-subtle">{command.detail}</span>
                  )}
                </span>
                {selected ? (
                  <span aria-hidden="true" className="inline-flex shrink-0">
                    <Kbd>↵</Kbd>
                  </span>
                ) : null}
              </div>
            </li>
          );
        })}
        {pending ? (
          <li role="presentation" className="flex flex-col gap-2 px-2.5 py-3" aria-hidden="true">
            <span className="skeleton h-3.5 w-1/2" />
            <span className="skeleton h-3.5 w-1/3" />
          </li>
        ) : null}
        {workspace.status === "failed" ? (
          <li role="presentation" className="px-2.5 py-3 text-xs text-text-muted">
            Your projects and runs could not be searched just now. {workspace.message}
          </li>
        ) : null}
        {results.length === 0 && !pending ? (
          <li
            role="presentation"
            className="flex flex-col items-center gap-1 px-3 py-10 text-center text-sm text-text-muted"
          >
            <Search className="mb-1 size-5 text-text-subtle" strokeWidth={1.5} aria-hidden="true" />
            <span className="min-w-0 break-words">
              Nothing matches <span className="font-medium text-text">{query.trim()}</span>
            </span>
            <span className="text-xs text-text-subtle">
              Try a project name, a company, a goal, a settings page or a docs topic.
            </span>
          </li>
        ) : null}
      </ul>
      <div className="flex h-10 shrink-0 items-center gap-4 border-t border-border bg-surface-2/60 px-4 text-xs text-text-subtle sm:px-5">
        <span className="flex items-center gap-1.5">
          <Kbd>↑</Kbd>
          <Kbd>↓</Kbd>
          move
        </span>
        <span className="flex items-center gap-1.5">
          <Kbd>↵</Kbd>
          open
        </span>
        <button
          type="button"
          onClick={onShortcuts}
          className="ml-auto flex items-center gap-1.5 rounded-sm transition-colors hover:text-text"
        >
          <Kbd>?</Kbd>
          shortcuts
        </button>
      </div>
    </dialog>
  );
}

function ShortcutsDialog({ onClose }: { onClose: () => void }) {
  const dialogRef = useModalDialog();
  const titleId = useId();
  const modifier = useModifierLabel();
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
      className="dialog fixed inset-x-0 top-[clamp(1rem,12vh,8rem)] bottom-auto m-0 mx-auto flex h-fit max-h-[calc(100dvh-2rem)] w-[min(32rem,calc(100vw-2rem))] max-w-none flex-col overflow-hidden p-0 text-text backdrop:bg-overlay open:animate-pop-in"
    >
      <div className="flex h-14 shrink-0 items-center justify-between gap-3 border-b border-border px-4 sm:px-5">
        <h2 id={titleId} className="title-card">
          Keyboard shortcuts
        </h2>
        <button type="button" onClick={onClose} className="btn btn-ghost btn-sm" autoFocus>
          Close
        </button>
      </div>
      <div className="flex min-h-0 flex-col gap-5 overflow-y-auto px-4 py-4 sm:px-5">
        {shortcutGroups(modifier).map((group) => (
          <section key={group.title} className="flex flex-col gap-2">
            <h3 className="text-xs font-medium text-text-subtle">{group.title}</h3>
            <dl className="flex flex-col divide-y divide-border rounded-lg border border-border">
              {group.shortcuts.map((shortcut) => (
                <div
                  key={shortcut.label}
                  className="flex min-w-0 items-center justify-between gap-4 px-3 py-2"
                >
                  <dt className="min-w-0 text-sm text-text-muted">{shortcut.label}</dt>
                  <dd className="flex shrink-0 items-center gap-1">
                    {shortcut.keys.map((key) => (
                      <Kbd key={key}>{key}</Kbd>
                    ))}
                  </dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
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
      aria-label="Search"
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
