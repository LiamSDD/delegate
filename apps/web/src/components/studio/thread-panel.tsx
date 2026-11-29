"use client";

import {
  STUDIO_COPY,
  STUDIO_LIMITS,
  STUDIO_PROMPT_MODES,
  type FileUsed,
  type Skill,
  type StudioPromptMode,
} from "@delegate/studio";
import { ArrowDown, ArrowUp, Bookmark, ChevronDown, Pencil, Square, X } from "lucide-react";
import Link from "next/link";
import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";

import { ModelPicker } from "@/components/model-picker/model-picker";
import { isByokEnabled } from "@/flags";
import { ATTACHMENT_UI_COPY, type AttachmentItem } from "@/lib/studio/attachments";
import { fillSummary, relativeTime } from "@/lib/studio/labels";
import {
  requestText,
  type ChangeGate,
  type ThreadEntry,
  type VersionAllowance,
} from "@/lib/studio/workbench-model";
import { cn } from "@/lib/utils";

import {
  AttachButton,
  AttachmentChips,
  filesFrom,
  FilesUsedList,
  useFileDrop,
} from "./attachments";
import {
  AssistantMessage,
  MessageAction,
  StepLine,
  SystemLine,
  UserMessage,
  WorkBlock,
  type StepStatus,
} from "./chat/messages";
import { ImproveButton, type ImproveState } from "./improve-prompt";
import { badgeClass } from "./notice";
import {
  chatTime,
  ChatTurn,
  MODE_COPY,
  SkillMenu,
  usePromptModeShortcut,
  useSkillMenu,
  type ChatEntry,
} from "./prompt-modes";
import { Menu, MenuChoice } from "./workbench-extras";

export interface BlockScope {
  pageId: string;
  blockId: string;
  pageTitle: string;
}

type TimelineItem =
  | { kind: "version"; at: number; entry: ThreadEntry }
  | { kind: "chat"; at: number; entry: ChatEntry };

function timeline(entries: readonly ThreadEntry[], chat: readonly ChatEntry[]): TimelineItem[] {
  const items: TimelineItem[] = [
    ...entries.map((entry) => ({
      kind: "version" as const,
      at: Date.parse(entry.version.createdAt),
      entry,
    })),
    ...chat.map((entry) => ({ kind: "chat" as const, at: chatTime(entry), entry })),
  ];
  return items
    .map((item, index) => ({ item, index }))
    .sort((a, b) => a.item.at - b.item.at || a.index - b.index)
    .map(({ item }) => item);
}

export function lastUserText(
  entries: readonly ThreadEntry[],
  chat: readonly ChatEntry[],
  pending: string | null = null,
): string | null {
  if (pending !== null) return pending;
  const items = timeline(entries, chat);
  for (const item of [...items].reverse()) {
    if (item.kind === "chat") return item.entry.question;
    const text = requestText(item.entry.request);
    if (text !== null && item.entry.firstOfRun) return text;
  }
  return null;
}

function systemText(entry: ThreadEntry): string | null {
  const { version, request } = entry;
  const number = `v${String(version.number)}`;
  if (request === null) return version.status === "scaffold" ? null : version.label;
  if (request.kind === "restore")
    return entry.restoredFrom === null
      ? `Restored an earlier version as ${number}`
      : `Restored v${String(entry.restoredFrom)} as ${number}`;
  if (request.kind === "edit") {
    const edits = request.edits ?? 1;
    return `Saved ${String(edits)} direct ${edits === 1 ? "edit" : "edits"} as ${number}`;
  }
  if (request.kind === "branch") return `Copied from another project as ${number}`;
  return null;
}

export function ThreadPanel({
  entries,
  selectedId,
  now,
  onSelect,
  onCompare,
  onRestore,
  restoring,
  canRestore,
  live,
  children,
  filesUsed,
  bookmarks,
  onBookmark,
  chat = [],
  onRetryChat,
  onEditMessage,
  onDropFiles,
  footer,
  empty,
}: {
  entries: ThreadEntry[];
  selectedId: string | null;
  now: number;
  onSelect: (versionId: string) => void;
  onCompare: (versionId: string) => void;
  onRestore: (versionId: string) => void;
  restoring: string | null;
  canRestore: boolean;
  live: ReactNode;
  children: ReactNode;
  filesUsed?: ReadonlyMap<string, readonly FileUsed[]>;
  bookmarks?: ReadonlyMap<string, string>;
  onBookmark?: (versionId: string, name: string | null) => void;
  chat?: readonly ChatEntry[];
  onRetryChat?: (question: string) => void;
  onEditMessage?: (text: string) => void;
  onDropFiles?: (files: File[]) => void;
  footer?: ReactNode;
  empty?: ReactNode;
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const pinnedRef = useRef(true);
  const [pinned, setPinned] = useState(true);
  const drop = useFileDrop(onDropFiles ?? (() => undefined), onDropFiles === undefined);
  const lastOfRun = new Map<string, ThreadEntry>();
  for (const entry of entries) {
    const known = lastOfRun.get(entry.version.runId);
    if (known === undefined || known.version.number < entry.version.number)
      lastOfRun.set(entry.version.runId, entry);
  }
  const [onlyBookmarks, setOnlyBookmarks] = useState(false);
  const marked = bookmarks ?? new Map<string, string>();
  const filtered = onlyBookmarks && marked.size > 0;
  const shown = filtered ? entries.filter((entry) => marked.has(entry.version.id)) : entries;
  const items = timeline(shown, filtered ? [] : chat);
  const count = items.length;
  useLayoutEffect(() => {
    const node = scrollRef.current;
    if (node === null) return;
    node.scrollTop = node.scrollHeight;
    pinnedRef.current = true;
    setPinned(true);
  }, [count]);
  useEffect(() => {
    const node = scrollRef.current;
    const content = contentRef.current;
    if (node === null || content === null || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      if (pinnedRef.current) node.scrollTop = node.scrollHeight;
    });
    observer.observe(content);
    return () => {
      observer.disconnect();
    };
  }, []);
  const onScroll = () => {
    const node = scrollRef.current;
    if (node === null) return;
    const near = node.scrollHeight - node.scrollTop - node.clientHeight < 80;
    if (near === pinnedRef.current) return;
    pinnedRef.current = near;
    setPinned(near);
  };
  const quiet = items.length === 0 && live === null;
  return (
    <div className="@container relative flex h-full min-h-0 flex-col" {...drop.handlers}>
      <div className="relative flex min-h-0 flex-1 flex-col">
        <div
          ref={scrollRef}
          onScroll={onScroll}
          className="relative min-h-0 flex-1 overflow-y-auto overscroll-contain [scrollbar-gutter:stable]"
        >
          <div
            ref={contentRef}
            className={cn(
              "mx-auto flex w-full max-w-[46rem] min-w-0 flex-col gap-7 px-4 pt-5 pb-6 @md:px-5",
              quiet && empty !== undefined ? "min-h-full" : "",
            )}
          >
            <h2 className="sr-only">Conversation</h2>
            {onBookmark === undefined || marked.size === 0 ? null : (
              <div className="-mb-3 flex items-center justify-end gap-2">
                <button
                  type="button"
                  aria-pressed={onlyBookmarks}
                  onClick={() => {
                    setOnlyBookmarks((current) => !current);
                  }}
                  className="btn btn-ghost btn-xs text-text-muted"
                >
                  <Bookmark aria-hidden="true" className="size-3.5" />
                  {onlyBookmarks
                    ? "Show everything"
                    : `${String(marked.size)} ${marked.size === 1 ? "bookmark" : "bookmarks"}`}
                </button>
              </div>
            )}
            {quiet && empty !== undefined ? empty : null}
            {items.length === 0 ? null : (
              <ol className="flex flex-col gap-7">
                {items.map((item) =>
                  item.kind === "version" ? (
                    <li
                      key={item.entry.version.id}
                      className="[contain-intrinsic-size:auto_180px] [content-visibility:auto]"
                    >
                      <VersionTurn
                        bookmark={marked.get(item.entry.version.id) ?? null}
                        {...(onBookmark === undefined ? {} : { onBookmark })}
                        {...(onEditMessage === undefined ? {} : { onEdit: onEditMessage })}
                        entry={item.entry}
                        selected={item.entry.version.id === selectedId}
                        now={now}
                        onSelect={onSelect}
                        onCompare={onCompare}
                        onRestore={onRestore}
                        restoring={restoring === item.entry.version.id}
                        canRestore={canRestore}
                        files={
                          lastOfRun.get(item.entry.version.runId) === item.entry
                            ? (filesUsed?.get(item.entry.version.runId) ?? [])
                            : []
                        }
                      />
                    </li>
                  ) : (
                    <li
                      key={item.entry.id}
                      className="[contain-intrinsic-size:auto_160px] [content-visibility:auto]"
                    >
                      <ChatTurn
                        entry={item.entry}
                        now={now}
                        {...(onRetryChat === undefined ? {} : { onRetry: onRetryChat })}
                        {...(onEditMessage === undefined ? {} : { onEdit: onEditMessage })}
                      />
                    </li>
                  ),
                )}
              </ol>
            )}
            {live}
          </div>
        </div>
        {pinned ? null : (
          <button
            type="button"
            aria-label="Jump to latest"
            title="Jump to latest"
            onClick={() => {
              const node = scrollRef.current;
              node?.scrollTo({ top: node.scrollHeight, behavior: "smooth" });
            }}
            className="absolute bottom-3 left-1/2 z-10 inline-flex size-8 -translate-x-1/2 animate-pop-in items-center justify-center rounded-full border border-border bg-surface text-text-muted shadow-md transition-colors duration-150 hover:text-text"
          >
            <ArrowDown className="size-4" aria-hidden="true" />
          </button>
        )}
      </div>
      <div className="mx-auto flex w-full max-w-[46rem] shrink-0 flex-col gap-2 px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] @md:px-4">
        {footer}
        {children}
      </div>
      {drop.dragging ? (
        <div className="pointer-events-none absolute inset-2 z-30 flex animate-fade-in items-center justify-center rounded-xl border-2 border-dashed border-accent bg-accent-soft/90 text-sm font-medium text-accent">
          Drop files to attach them
        </div>
      ) : null}
    </div>
  );
}

function VersionTurn({
  entry,
  selected,
  now,
  onSelect,
  onCompare,
  onRestore,
  restoring,
  canRestore,
  files,
  bookmark,
  onBookmark,
  onEdit,
}: {
  entry: ThreadEntry;
  selected: boolean;
  now: number;
  onSelect: (versionId: string) => void;
  onCompare: (versionId: string) => void;
  onRestore: (versionId: string) => void;
  restoring: boolean;
  canRestore: boolean;
  files: readonly FileUsed[];
  bookmark: string | null;
  onBookmark?: (versionId: string, name: string | null) => void;
  onEdit?: (text: string) => void;
}) {
  const { version } = entry;
  const number = String(version.number);
  const [naming, setNaming] = useState<string | null>(null);
  const checksStatus: StepStatus =
    entry.checks === null ? "pending" : entry.checks.tone === "warning" ? "warning" : "done";
  const scaffold = version.status === "scaffold";
  const kind = entry.request?.kind ?? null;
  const verb = scaffold
    ? "Set up"
    : kind === "restore" || entry.isRestore
      ? "Restored"
      : kind === "edit"
        ? "Saved"
        : "Built";
  const createdAt = new Date(version.createdAt);
  const said = entry.firstOfRun ? requestText(entry.request) : null;
  const note = said === null && entry.firstOfRun ? systemText(entry) : null;
  const time = relativeTime(version.createdAt, now);
  return (
    <article
      aria-label={`Version ${number}`}
      aria-current={selected ? "true" : undefined}
      className="flex min-w-0 flex-col gap-2.5"
    >
      {said === null ? null : (
        <UserMessage
          text={said}
          time={time}
          timeTitle={createdAt.toLocaleString()}
          actions={
            onEdit === undefined ? undefined : (
              <MessageAction
                label="Edit and send again"
                onClick={() => {
                  onEdit(said);
                }}
              >
                <Pencil aria-hidden="true" />
              </MessageAction>
            )
          }
        />
      )}
      {note === null ? null : (
        <SystemLine time={time} timeTitle={createdAt.toLocaleString()}>
          {note}
        </SystemLine>
      )}
      <AssistantMessage>
        <WorkBlock
          status={checksStatus === "warning" ? "warning" : "done"}
          summary={
            <>
              <span className="text-text">
                {kind === "restore" && entry.restoredFrom !== null
                  ? `Restored v${String(entry.restoredFrom)} as v${number}`
                  : `${verb} v${number}`}
              </span>
              {` · ${String(version.blocks.total)} ${version.blocks.total === 1 ? "block" : "blocks"}`}
              {entry.checks === null ? "" : ` · ${entry.checks.text}`}
            </>
          }
        >
          <ol aria-label={`What happened in version ${number}`} className="flex flex-col">
            <StepLine status="done">
              {scaffold
                ? "Laid out the starting pages"
                : kind === "restore"
                  ? `Took the content of v${String(entry.restoredFrom ?? "?")}`
                  : kind === "edit"
                    ? "Applied your direct edits, with no model call"
                    : "Read your request"}
            </StepLine>
            <StepLine status="done">
              {kind === "restore" || kind === "edit" ? "Holds" : "Wrote"}{" "}
              {fillSummary(version.blocks)}
            </StepLine>
            <StepLine status={checksStatus}>
              {entry.checks === null ? "Checks not run" : `Checked the files: ${entry.checks.text}`}
            </StepLine>
            <StepLine status="done">
              Committed v{number}
              {entry.parentNumber === null ? "" : ` from v${String(entry.parentNumber)}`}
            </StepLine>
          </ol>
          <FilesUsedList files={files} />
          <div className="-ml-2 flex flex-wrap items-center gap-0.5">
            <Link href={entry.runHref} className="btn btn-ghost btn-xs text-text-muted">
              Run details
            </Link>
            {entry.parentNumber === null ? null : (
              <button
                type="button"
                onClick={() => {
                  onCompare(version.id);
                }}
                className="btn btn-ghost btn-xs text-text-muted"
              >
                Compare with v{entry.parentNumber}
              </button>
            )}
          </div>
        </WorkBlock>
        <div
          className={cn(
            "group/checkpoint -mx-2 flex min-w-0 items-start gap-2 rounded-lg px-2 py-1 transition-colors duration-150",
            selected ? "bg-accent-soft/60" : "hover:bg-surface-2/50",
          )}
        >
          <div className="flex min-h-6 min-w-0 flex-1 flex-wrap items-center gap-x-1.5 gap-y-1">
            <button
              type="button"
              onClick={() => {
                onSelect(version.id);
              }}
              aria-pressed={selected}
              title={selected ? "Shown in the preview" : "Show this version in the preview"}
              className="rounded-sm text-xs font-medium text-text tabular transition-colors hover:text-accent"
            >
              v{number}
            </button>
            {entry.isHead ? (
              <span className={badgeClass("accent")}>Current</span>
            ) : selected ? (
              <span className={badgeClass()}>In preview</span>
            ) : null}
            {bookmark === null ? null : (
              <span className={cn(badgeClass(), "max-w-40")}>
                <span className="truncate">{bookmark}</span>
              </span>
            )}
            {entry.badges.map((badge) => (
              <span key={badge.key} className={badgeClass(badge.tone)}>
                {badge.label}
              </span>
            ))}
          </div>
          <div className="flex h-6 shrink-0 items-center gap-0.5 opacity-0 transition-opacity duration-150 group-hover/checkpoint:opacity-100 group-focus-within/checkpoint:opacity-100 group-hover/msg:opacity-100 [@media(hover:none)]:opacity-100">
            {selected ? null : (
              <button
                type="button"
                onClick={() => {
                  onSelect(version.id);
                }}
                className="btn btn-ghost btn-xs h-6 text-text-muted"
              >
                Preview
              </button>
            )}
            {entry.isHead || !canRestore ? null : (
              <button
                type="button"
                disabled={restoring}
                onClick={() => {
                  onRestore(version.id);
                }}
                className="btn btn-ghost btn-xs h-6 text-text-muted"
              >
                {restoring ? "Restoring…" : "Restore"}
              </button>
            )}
            {onBookmark === undefined ? null : (
              <button
                type="button"
                aria-label={bookmark === null ? "Bookmark" : "Remove bookmark"}
                title={bookmark === null ? "Bookmark this version" : "Remove bookmark"}
                aria-pressed={bookmark !== null}
                onClick={() => {
                  if (bookmark === null) setNaming(`Version ${number}`);
                  else onBookmark(version.id, null);
                }}
                className="btn btn-ghost btn-xs btn-icon size-6 text-text-muted aria-pressed:text-accent"
              >
                <Bookmark
                  aria-hidden="true"
                  className={cn("size-3.5", bookmark === null ? "" : "fill-current")}
                />
              </button>
            )}
          </div>
        </div>
        {naming === null || onBookmark === undefined ? null : (
          <form
            className="flex min-w-0 animate-fade-in items-center gap-1.5"
            onSubmit={(event) => {
              event.preventDefault();
              const name = naming.trim();
              if (name === "") return;
              onBookmark(version.id, name);
              setNaming(null);
            }}
          >
            <input
              aria-label={`Bookmark name for version ${number}`}
              value={naming}
              maxLength={60}
              autoFocus
              onChange={(event) => {
                setNaming(event.target.value);
              }}
              onKeyDown={(event) => {
                if (event.key === "Escape") setNaming(null);
              }}
              className="field h-8 min-w-0 flex-1"
            />
            <button type="submit" className="btn btn-secondary btn-sm">
              Save
            </button>
            <button
              type="button"
              aria-label="Cancel"
              onClick={() => {
                setNaming(null);
              }}
              className="btn btn-ghost btn-sm btn-icon"
            >
              <X className="size-4" aria-hidden="true" />
            </button>
          </form>
        )}
      </AssistantMessage>
    </article>
  );
}

export function ModeMenu({
  mode,
  onMode,
}: {
  mode: StudioPromptMode;
  onMode: (mode: StudioPromptMode) => void;
}) {
  return (
    <Menu
      label="Prompt mode"
      side="top"
      triggerLabel={`Mode: ${MODE_COPY[mode].label}. Alt + P to switch.`}
      triggerClassName="btn btn-ghost btn-xs h-8 gap-1 px-2 text-text-muted hover:text-text"
      trigger={
        <>
          {MODE_COPY[mode].label}
          <ChevronDown className="size-3.5 text-text-subtle" aria-hidden="true" />
        </>
      }
    >
      {STUDIO_PROMPT_MODES.map((entry) => (
        <MenuChoice
          key={entry}
          checked={entry === mode}
          detail={MODE_COPY[entry].hint}
          onSelect={() => {
            onMode(entry);
          }}
        >
          {MODE_COPY[entry].label}
        </MenuChoice>
      ))}
    </Menu>
  );
}

const PLACEHOLDER: Record<StudioPromptMode, string> = {
  build: "Ask Delegate to build or change something…",
  chat: "Ask a question about this project…",
  plan: "Describe what to plan before building…",
};

function useAutoGrow(ref: RefObject<HTMLTextAreaElement | null>, value: string) {
  useLayoutEffect(() => {
    const node = ref.current;
    if (node === null || typeof CSS === "undefined" || CSS.supports("field-sizing", "content"))
      return;
    node.style.height = "auto";
    node.style.height = `${String(node.scrollHeight)}px`;
  }, [ref, value]);
}

export function ChangeComposer({
  value,
  onChange,
  onSubmit,
  scope,
  onClearScope,
  gate,
  allowance,
  sending,
  onBranch,
  branching,
  inputRef,
  models = isByokEnabled({}),
  attachments,
  mode = "build",
  onMode,
  skills = [],
  generating = false,
  onStop,
  stopping = false,
  onRecall,
  improve,
}: {
  value: string;
  onChange: (value: string) => void;
  onSubmit: () => void;
  scope: BlockScope | null;
  onClearScope: () => void;
  gate: ChangeGate;
  allowance: VersionAllowance;
  sending: boolean;
  onBranch: () => void;
  branching: boolean;
  inputRef: RefObject<HTMLTextAreaElement | null>;
  models?: boolean;
  attachments?: {
    items: readonly AttachmentItem[];
    add: (files: File[]) => void;
    remove: (key: string) => void;
    busy: boolean;
  };
  mode?: StudioPromptMode;
  onMode?: (mode: StudioPromptMode) => void;
  skills?: readonly Skill[];
  generating?: boolean;
  onStop?: () => void;
  stopping?: boolean;
  onRecall?: () => string | null;
  improve?: { state: ImproveState; onImprove: (text: string) => void };
}) {
  const id = useId();
  const reasonId = useId();
  const hintId = useId();
  const rulesId = useId();
  const [panelHost, setPanelHost] = useState<HTMLDivElement | null>(null);
  const [modelError, setModelError] = useState<string | null>(null);
  const building = mode === "build";
  const disabled = (building && !gate.allowed) || sending;
  const busy = attachments?.busy === true;
  const ready = !disabled && !busy && value.trim() !== "";
  const shortcut = usePromptModeShortcut(mode, onMode ?? (() => undefined));
  const menu = useSkillMenu(value, onChange, inputRef, skills);
  const canStop = generating && onStop !== undefined;
  useAutoGrow(inputRef, value);
  if (gate.block === "version_cap" && building)
    return (
      <div className="@container flex flex-col gap-2" role="status">
        <div className="flex flex-col gap-3 rounded-2xl border border-border bg-surface p-4 shadow-xs">
          <p className="text-sm text-text text-pretty">{STUDIO_COPY.versionLimit}</p>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={onBranch}
              disabled={branching}
            >
              {branching ? "Branching…" : "Branch into a new project"}
            </button>
            {onMode === undefined ? null : <ModeMenu mode={mode} onMode={onMode} />}
          </div>
        </div>
      </div>
    );
  const footnote = busy
    ? ATTACHMENT_UI_COPY.waiting
    : mode === "plan"
      ? "Writes a plan first. Nothing is built until you approve it."
      : null;
  return (
    <div ref={setPanelHost} className="relative">
      <form
        className="@container flex flex-col gap-1.5"
        onSubmit={(event) => {
          event.preventDefault();
          if (ready) onSubmit();
        }}
      >
        <label htmlFor={id} className="sr-only">
          {mode === "chat"
            ? "Ask about the project"
            : mode === "plan"
              ? "Plan a change"
              : "Ask for a change"}
        </label>
        <div className="flex flex-col rounded-2xl border border-border bg-surface shadow-xs transition-[border-color,box-shadow] duration-200 focus-within:border-border-strong focus-within:shadow-sm">
          {scope === null ? null : (
            <span className="mx-2.5 mt-2.5 inline-flex h-7 max-w-[calc(100%-1.25rem)] animate-fade-in items-center gap-1.5 self-start rounded-lg bg-accent-soft pr-1 pl-2.5 text-xs text-accent">
              <span className="truncate">
                Scoped to <span className="font-mono">{scope.blockId}</span> on {scope.pageTitle}
              </span>
              <button
                type="button"
                onClick={onClearScope}
                aria-label="Remove the block scope"
                className="inline-flex size-5 shrink-0 items-center justify-center rounded-sm transition-colors hover:bg-accent/10"
              >
                <X className="size-3.5" aria-hidden="true" />
              </button>
            </span>
          )}
          {attachments === undefined || attachments.items.length === 0 ? null : (
            <div className="px-2.5 pt-2.5">
              <AttachmentChips
                items={attachments.items}
                onRemove={attachments.remove}
                rulesId={rulesId}
                quietRules
              />
            </div>
          )}
          <textarea
            id={id}
            ref={inputRef}
            value={value}
            rows={2}
            maxLength={STUDIO_LIMITS.changeRequestChars}
            disabled={disabled}
            aria-describedby={gate.reason === null || !building ? hintId : `${hintId} ${reasonId}`}
            onChange={(event) => {
              onChange(event.target.value);
              menu.track(event.target);
            }}
            onSelect={(event) => {
              menu.track(event.currentTarget);
            }}
            onPaste={(event) => {
              if (attachments === undefined || disabled) return;
              const pasted = filesFrom(event.clipboardData.files);
              if (pasted.length === 0) return;
              attachments.add(pasted);
              if (event.clipboardData.getData("text") === "") event.preventDefault();
            }}
            onKeyDown={(event) => {
              if (shortcut(event) || menu.onKeyDown(event)) return;
              if (event.key === "Escape") {
                if (canStop) {
                  event.preventDefault();
                  onStop();
                } else if (scope !== null) {
                  event.preventDefault();
                  onClearScope();
                }
                return;
              }
              if (event.key === "ArrowUp" && value === "" && onRecall !== undefined) {
                const recalled = onRecall();
                if (recalled === null) return;
                event.preventDefault();
                onChange(recalled);
                return;
              }
              if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                event.preventDefault();
                if (ready) onSubmit();
              }
            }}
            placeholder={scope === null ? PLACEHOLDER[mode] : "What should change in this block?"}
            className="block max-h-60 min-h-14 w-full resize-none overflow-y-auto bg-transparent px-3.5 pt-3 pb-1 text-sm leading-6 text-text outline-none field-sizing-content placeholder:text-text-subtle disabled:cursor-not-allowed"
          />
          <SkillMenu matches={menu.matches} active={menu.active} onPick={menu.pick} />
          <div className="flex min-w-0 items-center gap-1 px-2 pt-1 pb-2">
            {attachments === undefined ? null : (
              <AttachButton
                compact
                disabled={disabled}
                onFiles={attachments.add}
                {...(attachments.items.length === 0 ? {} : { describedBy: rulesId })}
              />
            )}
            {onMode === undefined ? null : <ModeMenu mode={mode} onMode={onMode} />}
            {improve === undefined || mode === "chat" ? null : (
              <ImproveButton
                value={value}
                state={improve.state}
                onImprove={improve.onImprove}
                disabled={disabled}
              />
            )}
            <div className="ml-auto flex max-w-full min-w-0 items-center gap-1.5">
              {models ? (
                <div className="min-w-0">
                  <ModelPicker
                    placement="above"
                    onError={setModelError}
                    {...(panelHost === null ? {} : { panelHost })}
                  />
                </div>
              ) : null}
              {canStop ? (
                <button
                  type="button"
                  onClick={onStop}
                  disabled={stopping}
                  aria-label={stopping ? "Stopping" : "Stop"}
                  title="Stop (Esc)"
                  className="inline-flex size-8 shrink-0 animate-pop-in items-center justify-center rounded-full bg-ink text-ink-fg transition-opacity duration-150 hover:opacity-85 disabled:opacity-50"
                >
                  <Square className="size-3 fill-current" aria-hidden="true" />
                </button>
              ) : (
                <button
                  type="submit"
                  aria-disabled={!ready}
                  aria-label={MODE_COPY[mode].send}
                  title={`${MODE_COPY[mode].send} (Enter)`}
                  className="inline-flex size-8 shrink-0 items-center justify-center rounded-full bg-ink text-ink-fg transition-[opacity,transform,background-color] duration-150 hover:opacity-85 active:scale-95 aria-disabled:cursor-not-allowed aria-disabled:bg-surface-3 aria-disabled:text-text-subtle aria-disabled:hover:opacity-100 aria-disabled:active:scale-100"
                >
                  {sending ? (
                    <span
                      className="size-3.5 rounded-full border-[1.5px] border-current/30 border-t-current motion-safe:animate-spin"
                      aria-hidden="true"
                    />
                  ) : (
                    <ArrowUp className="size-4" strokeWidth={2.25} aria-hidden="true" />
                  )}
                </button>
              )}
            </div>
          </div>
        </div>
        <div className="flex min-h-4 flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 px-2 text-xs text-text-subtle">
          <p id={hintId} className="min-w-0 text-pretty">
            {footnote ?? (
              <span className="sr-only">Enter to send, Shift + Enter for a new line.</span>
            )}
          </p>
          <span className="shrink-0 tabular">
            {mode === "chat"
              ? "No version used"
              : `${String(allowance.left)} of ${String(allowance.limit)} versions left`}
          </span>
        </div>
        {modelError === null ? null : (
          <p role="alert" className="px-2 text-xs text-danger">
            {modelError}
          </p>
        )}
        {gate.reason === null || !building ? null : (
          <p id={reasonId} className="px-2 text-xs text-text-muted text-pretty">
            {gate.reason}
          </p>
        )}
      </form>
    </div>
  );
}
