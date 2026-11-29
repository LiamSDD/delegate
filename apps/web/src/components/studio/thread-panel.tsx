"use client";

import {
  STUDIO_COPY,
  STUDIO_LIMITS,
  type FileUsed,
  type Skill,
  type StudioPromptMode,
} from "@delegate/studio";
import { CornerDownLeft, RefreshCw, X } from "lucide-react";
import Link from "next/link";
import { useEffect, useId, useRef, useState, type ReactNode, type RefObject } from "react";

import { ModelPicker } from "@/components/model-picker/model-picker";
import { isByokEnabled } from "@/flags";
import { ATTACHMENT_UI_COPY, type AttachmentItem } from "@/lib/studio/attachments";
import { fillSummary, relativeTime } from "@/lib/studio/labels";
import type { ChangeGate, ThreadEntry, VersionAllowance } from "@/lib/studio/workbench-model";
import { cn } from "@/lib/utils";

import {
  AttachButton,
  AttachmentChips,
  DropOverlay,
  FilesUsedList,
  useFileDrop,
} from "./attachments";
import { badgeClass } from "./notice";
import {
  MODE_COPY,
  ModeSwitch,
  SkillMenu,
  usePromptModeShortcut,
  useSkillMenu,
} from "./prompt-modes";

export interface BlockScope {
  pageId: string;
  blockId: string;
  pageTitle: string;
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
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const lastOfRun = new Map<string, string>();
  for (const entry of entries) {
    const known = entries.find((other) => other.version.id === lastOfRun.get(entry.version.runId));
    if (known === undefined || known.version.number < entry.version.number)
      lastOfRun.set(entry.version.runId, entry.version.id);
  }
  const [onlyBookmarks, setOnlyBookmarks] = useState(false);
  const marked = bookmarks ?? new Map<string, string>();
  const shown =
    onlyBookmarks && marked.size > 0
      ? entries.filter((entry) => marked.has(entry.version.id))
      : entries;
  const count = entries.length;
  useEffect(() => {
    const node = scrollRef.current;
    if (node !== null) node.scrollTop = node.scrollHeight;
  }, [count]);
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div ref={scrollRef} className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-3">
        <h2 className="sr-only">Requests and versions</h2>
        {onBookmark === undefined || marked.size === 0 ? null : (
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs text-text-subtle tabular">
              {marked.size} {marked.size === 1 ? "bookmark" : "bookmarks"}
            </span>
            <button
              type="button"
              aria-pressed={onlyBookmarks}
              onClick={() => {
                setOnlyBookmarks((current) => !current);
              }}
              className="chip"
            >
              {onlyBookmarks ? "Showing bookmarks" : "Bookmarks only"}
            </button>
          </div>
        )}
        <ol className="flex flex-col gap-4">
          {shown.map((entry) => (
            <li key={entry.version.id}>
              <VersionCard
                bookmark={marked.get(entry.version.id) ?? null}
                {...(onBookmark === undefined ? {} : { onBookmark })}
                entry={entry}
                selected={entry.version.id === selectedId}
                now={now}
                onSelect={onSelect}
                onCompare={onCompare}
                onRestore={onRestore}
                restoring={restoring === entry.version.id}
                canRestore={canRestore}
                files={
                  lastOfRun.get(entry.version.runId) === entry.version.id
                    ? (filesUsed?.get(entry.version.runId) ?? [])
                    : []
                }
              />
            </li>
          ))}
        </ol>
        {live}
      </div>
      <div className="border-t border-border bg-surface p-3">{children}</div>
    </div>
  );
}

function VersionCard({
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
}) {
  const { version } = entry;
  const generation = entry.badges[0];
  const [naming, setNaming] = useState<string | null>(null);
  return (
    <article
      aria-label={`Version ${String(version.number)}`}
      aria-current={selected ? "true" : undefined}
      className="flex flex-col gap-2"
    >
      <p className="ml-8 max-w-full self-end rounded-lg bg-surface-2 px-3 py-2 text-sm break-words text-text text-pretty">
        {version.label}
      </p>
      <div
        className={cn(
          "flex flex-col gap-2 rounded-lg border bg-surface p-3 transition-colors",
          selected ? "border-accent" : "border-border",
        )}
      >
        <button
          type="button"
          onClick={() => {
            onSelect(version.id);
          }}
          aria-pressed={selected}
          className="flex min-w-0 flex-wrap items-center gap-2 text-left"
        >
          <span className="text-sm font-semibold text-text tabular">v{version.number}</span>
          {entry.isHead ? <span className={badgeClass("accent")}>Current</span> : null}
          {bookmark === null ? null : (
            <span className={cn(badgeClass(), "max-w-40")}>
              <span className="truncate">{bookmark}</span>
            </span>
          )}
          {generation === undefined ? null : (
            <span className={badgeClass(generation.tone)}>{generation.label}</span>
          )}
        </button>
        <div className="flex flex-wrap items-center gap-1.5">
          {entry.badges.slice(1).map((badge) => (
            <span key={badge.key} className={badgeClass(badge.tone)}>
              {badge.label}
            </span>
          ))}
          {entry.checks === null ? (
            <span className={badgeClass()}>Checks not run</span>
          ) : (
            <span
              className={badgeClass(
                entry.checks.tone === "success"
                  ? "success"
                  : entry.checks.tone === "warning"
                    ? "warning"
                    : "neutral",
              )}
            >
              {entry.checks.text}
            </span>
          )}
        </div>
        <p className="text-xs text-text-subtle">
          {fillSummary(version.blocks)}
          {entry.parentNumber === null ? "" : ` · from v${String(entry.parentNumber)}`} ·{" "}
          {relativeTime(version.createdAt, now)}
        </p>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs font-medium">
          <Link
            href={entry.runHref}
            className="text-text-muted underline-offset-4 hover:text-text hover:underline"
          >
            Run
          </Link>
          {entry.parentNumber === null ? null : (
            <button
              type="button"
              onClick={() => {
                onCompare(version.id);
              }}
              className="text-text-muted hover:text-text"
            >
              Compare with v{entry.parentNumber}
            </button>
          )}
          {onBookmark === undefined ? null : (
            <button
              type="button"
              onClick={() => {
                if (bookmark === null) setNaming(`Version ${String(version.number)}`);
                else onBookmark(version.id, null);
              }}
              className="text-text-muted hover:text-text"
            >
              {bookmark === null ? "Bookmark" : "Remove bookmark"}
            </button>
          )}
          {entry.isHead || !canRestore ? null : (
            <button
              type="button"
              disabled={restoring}
              onClick={() => {
                onRestore(version.id);
              }}
              className="text-text-muted hover:text-text disabled:cursor-not-allowed disabled:opacity-60"
            >
              {restoring ? "Restoring…" : "Restore"}
            </button>
          )}
        </div>
        <FilesUsedList files={files} />
        {naming === null || onBookmark === undefined ? null : (
          <form
            className="flex items-center gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              const name = naming.trim();
              if (name === "") return;
              onBookmark(version.id, name);
              setNaming(null);
            }}
          >
            <input
              aria-label={`Bookmark name for version ${String(version.number)}`}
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
      </div>
    </article>
  );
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
  const drop = useFileDrop(
    attachments?.add ?? (() => undefined),
    disabled || attachments === undefined,
  );
  const ready = !disabled && !busy && value.trim() !== "";
  const shortcut = usePromptModeShortcut(mode, onMode ?? (() => undefined));
  const menu = useSkillMenu(value, onChange, inputRef, skills);
  const switcher =
    onMode === undefined ? null : <ModeSwitch mode={mode} onMode={onMode} size="sm" />;
  if (gate.block === "version_cap" && building)
    return (
      <div className="flex flex-col gap-3" role="status">
        {switcher}
        <p className="text-sm text-text text-pretty">{STUDIO_COPY.versionLimit}</p>
        <button
          type="button"
          className="btn btn-secondary btn-sm self-start"
          onClick={onBranch}
          disabled={branching}
        >
          {branching ? "Branching…" : "Branch into a new project"}
        </button>
      </div>
    );
  return (
    <div ref={setPanelHost} className="relative">
      <form
        className="flex flex-col gap-2"
        {...drop.handlers}
        onSubmit={(event) => {
          event.preventDefault();
          if (ready) onSubmit();
        }}
      >
        <div className="flex items-baseline justify-between gap-2">
          <label htmlFor={id} className="field-label">
            {mode === "chat"
              ? "Ask about the project"
              : mode === "plan"
                ? "Plan a change"
                : "Ask for a change"}
          </label>
          <span className="shrink-0 text-xs text-text-subtle tabular">
            {mode === "chat"
              ? "no version used"
              : `${String(allowance.left)} of ${String(allowance.limit)} versions left`}
          </span>
        </div>
        {switcher}
        {scope === null ? null : (
          <span className="inline-flex h-7 max-w-full items-center gap-1.5 self-start rounded-md bg-accent-soft pr-1 pl-2 text-xs text-accent">
            <span className="truncate">
              Scoped to <span className="font-mono">{scope.blockId}</span> on {scope.pageTitle}
            </span>
            <button
              type="button"
              onClick={onClearScope}
              aria-label="Remove the block scope"
              className="inline-flex size-5 shrink-0 items-center justify-center rounded-xs transition-colors hover:bg-accent/10"
            >
              <X className="size-3.5" aria-hidden="true" />
            </button>
          </span>
        )}
        <DropOverlay active={drop.dragging}>
          <div className="rounded-lg border border-border bg-surface transition-colors focus-within:border-accent">
            <textarea
              id={id}
              ref={inputRef}
              value={value}
              rows={2}
              maxLength={STUDIO_LIMITS.changeRequestChars}
              disabled={disabled}
              aria-describedby={
                gate.reason === null || !building ? hintId : `${hintId} ${reasonId}`
              }
              onChange={(event) => {
                onChange(event.target.value);
                menu.track(event.target);
              }}
              onSelect={(event) => {
                menu.track(event.currentTarget);
              }}
              onKeyDown={(event) => {
                if (shortcut(event) || menu.onKeyDown(event)) return;
                if (event.key === "Enter" && !event.shiftKey) {
                  event.preventDefault();
                  if (ready) onSubmit();
                }
              }}
              placeholder={
                mode === "chat"
                  ? "Which pages link to pricing? How do I add a form?"
                  : mode === "plan"
                    ? "Plan a booking page with a FAQ…"
                    : scope === null
                      ? "Add a pricing section, warmer copy, a dark theme… Type / for a skill"
                      : "What should change in this block?"
              }
              className="block w-full resize-none bg-transparent px-3 pt-3 pb-1 text-sm text-text outline-none placeholder:text-text-subtle disabled:cursor-not-allowed"
            />
            <SkillMenu matches={menu.matches} active={menu.active} onPick={menu.pick} />
            <div className="flex items-center gap-1 px-2 pb-2">
              {attachments === undefined ? null : (
                <AttachButton
                  compact
                  disabled={disabled}
                  onFiles={attachments.add}
                  {...(attachments.items.length === 0 ? {} : { describedBy: rulesId })}
                />
              )}
              {models ? (
                <div className="min-w-0 flex-1">
                  <ModelPicker
                    placement="above"
                    onError={setModelError}
                    {...(panelHost === null ? {} : { panelHost })}
                  />
                </div>
              ) : (
                <span id={hintId} className="min-w-0 flex-1 truncate px-1 text-xs text-text-subtle">
                  {busy
                    ? ATTACHMENT_UI_COPY.waiting
                    : "Enter to send · Shift + Enter for a new line"}
                </span>
              )}
              <button
                type="submit"
                aria-disabled={!ready}
                className="btn btn-primary btn-sm ml-auto aria-disabled:pointer-events-auto aria-disabled:cursor-not-allowed"
              >
                {sending ? (
                  <RefreshCw className="size-3.5 motion-safe:animate-spin" aria-hidden="true" />
                ) : null}
                {MODE_COPY[mode].send}
                <CornerDownLeft className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
              </button>
            </div>
          </div>
        </DropOverlay>
        {attachments === undefined ? null : (
          <AttachmentChips
            items={attachments.items}
            onRemove={attachments.remove}
            rulesId={rulesId}
          />
        )}
        {models ? (
          <p id={hintId} className="text-xs text-text-subtle">
            {busy ? ATTACHMENT_UI_COPY.waiting : "Enter to send · Shift + Enter for a new line"}
          </p>
        ) : null}
        {modelError === null ? null : (
          <p role="alert" className="text-xs text-danger">
            {modelError}
          </p>
        )}
        {gate.reason === null || !building ? null : (
          <p id={reasonId} className="text-xs text-text-muted">
            {gate.reason}
          </p>
        )}
      </form>
    </div>
  );
}
