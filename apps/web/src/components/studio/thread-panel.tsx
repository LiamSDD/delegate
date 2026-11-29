"use client";

import { STUDIO_COPY, STUDIO_LIMITS, type FileUsed } from "@delegate/studio";
import {
  ArrowUpRight,
  Columns2,
  CornerDownLeft,
  GitBranch,
  History,
  RefreshCw,
  Target,
  X,
} from "lucide-react";
import Link from "next/link";
import { useEffect, useId, useRef, useState, type ReactNode, type RefObject } from "react";

import { ModelPicker } from "@/components/model-picker/model-picker";
import { isByokEnabled } from "@/flags";
import { ATTACHMENT_UI_COPY, type AttachmentItem } from "@/lib/studio/attachments";
import { fillSummary, relativeTime } from "@/lib/studio/labels";
import type { ChangeGate, ThreadEntry, VersionAllowance } from "@/lib/studio/workbench-model";
import { cn } from "@/lib/utils";

import { actionButton, Chip, Eyebrow } from "../run/primitives";
import {
  AttachButton,
  AttachmentChips,
  DropOverlay,
  FilesUsedList,
  useFileDrop,
} from "./attachments";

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
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const lastOfRun = new Map<string, string>();
  for (const entry of entries) {
    const known = entries.find((other) => other.version.id === lastOfRun.get(entry.version.runId));
    if (known === undefined || known.version.number < entry.version.number)
      lastOfRun.set(entry.version.runId, entry.version.id);
  }
  const count = entries.length;
  useEffect(() => {
    const node = scrollRef.current;
    if (node !== null) node.scrollTop = node.scrollHeight;
  }, [count]);
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div ref={scrollRef} className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-3 py-3">
        <h2 className="sr-only">Requests and versions</h2>
        <ol className="flex flex-col gap-3">
          {entries.map((entry) => (
            <li key={entry.version.id}>
              <VersionCard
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
      <div className="border-t border-border bg-surface px-3 py-3">{children}</div>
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
}) {
  const { version } = entry;
  const generation = entry.badges[0];
  return (
    <article
      aria-label={`Version ${String(version.number)}`}
      aria-current={selected ? "true" : undefined}
      className="flex flex-col gap-2"
    >
      <p className="ml-6 self-end rounded-lg rounded-br-sm bg-surface-2 px-3 py-2 text-sm text-text text-pretty">
        {version.label}
      </p>
      <div
        className={cn(
          "flex flex-col gap-2 rounded-lg border bg-surface px-3 py-2.5 transition-colors",
          selected ? "border-accent shadow-[0_0_0_3px_var(--accent-soft)]" : "border-border",
        )}
      >
        <button
          type="button"
          onClick={() => {
            onSelect(version.id);
          }}
          aria-pressed={selected}
          className="flex items-center gap-2 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
        >
          <span className="font-mono text-sm font-medium tabular">v{version.number}</span>
          {entry.isHead ? <Chip tone="accent">Current</Chip> : null}
          {generation === undefined ? null : <Chip tone={generation.tone}>{generation.label}</Chip>}
        </button>
        <div className="flex flex-wrap items-center gap-1.5">
          {entry.badges.slice(1).map((badge) => (
            <Chip key={badge.key} tone={badge.tone}>
              {badge.label}
            </Chip>
          ))}
          {entry.checks === null ? (
            <Chip>Checks not run</Chip>
          ) : (
            <Chip
              tone={
                entry.checks.tone === "success"
                  ? "success"
                  : entry.checks.tone === "warning"
                    ? "warning"
                    : "neutral"
              }
            >
              {entry.checks.text}
            </Chip>
          )}
        </div>
        <p className="text-xs text-text-muted">
          {fillSummary(version.blocks)}
          {entry.parentNumber === null ? "" : ` · from v${String(entry.parentNumber)}`} ·{" "}
          {relativeTime(version.createdAt, now)}
        </p>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
          <Link
            href={entry.runHref}
            className="inline-flex items-center gap-1 text-text-muted underline-offset-4 hover:text-text hover:underline"
          >
            Run
            <ArrowUpRight className="size-3" aria-hidden="true" />
          </Link>
          {entry.parentNumber === null ? null : (
            <button
              type="button"
              onClick={() => {
                onCompare(version.id);
              }}
              className="inline-flex items-center gap-1 text-text-muted hover:text-text"
            >
              <Columns2 className="size-3" aria-hidden="true" />
              Compare with v{entry.parentNumber}
            </button>
          )}
          {entry.isHead || !canRestore ? null : (
            <button
              type="button"
              disabled={restoring}
              onClick={() => {
                onRestore(version.id);
              }}
              className="inline-flex items-center gap-1 text-text-muted hover:text-text disabled:opacity-60"
            >
              <History className="size-3" aria-hidden="true" />
              {restoring ? "Restoring…" : "Restore"}
            </button>
          )}
        </div>
        <FilesUsedList files={files} />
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
}) {
  const id = useId();
  const reasonId = useId();
  const hintId = useId();
  const rulesId = useId();
  const [panelHost, setPanelHost] = useState<HTMLDivElement | null>(null);
  const [modelError, setModelError] = useState<string | null>(null);
  const disabled = !gate.allowed || sending;
  const busy = attachments?.busy === true;
  const drop = useFileDrop(
    attachments?.add ?? (() => undefined),
    disabled || attachments === undefined,
  );
  const ready = !disabled && !busy && value.trim() !== "";
  if (gate.block === "version_cap")
    return (
      <div className="flex flex-col gap-2" role="status">
        <p className="text-sm text-text text-pretty">{STUDIO_COPY.versionLimit}</p>
        <button type="button" className={actionButton} onClick={onBranch} disabled={branching}>
          <GitBranch className="size-3.5" aria-hidden="true" />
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
        <div className="flex items-center justify-between gap-2">
          <label htmlFor={id}>
            <Eyebrow>Ask for a change</Eyebrow>
          </label>
          <span className="font-mono text-2xs text-text-subtle tabular">
            {allowance.left} of {allowance.limit} versions left
          </span>
        </div>
        {scope === null ? null : (
          <span className="inline-flex max-w-full items-center gap-1.5 self-start rounded-md border border-accent/40 bg-accent-soft px-2 py-1 text-xs text-accent">
            <Target className="size-3 shrink-0" aria-hidden="true" />
            <span className="truncate">
              Scoped to <span className="font-mono">{scope.blockId}</span> on {scope.pageTitle}
            </span>
            <button
              type="button"
              onClick={onClearScope}
              aria-label="Remove the block scope"
              className="-mr-1 inline-flex size-5 items-center justify-center rounded hover:bg-accent/10"
            >
              <X className="size-3" aria-hidden="true" />
            </button>
          </span>
        )}
        <DropOverlay active={drop.dragging}>
          <div className="rounded-lg border border-border-strong bg-surface focus-within:border-accent focus-within:shadow-[0_0_0_3px_var(--accent-soft)]">
            <textarea
              id={id}
              ref={inputRef}
              value={value}
              rows={2}
              maxLength={STUDIO_LIMITS.changeRequestChars}
              disabled={disabled}
              aria-describedby={gate.reason === null ? hintId : `${hintId} ${reasonId}`}
              onChange={(event) => {
                onChange(event.target.value);
              }}
              onKeyDown={(event) => {
                if (event.key === "Enter" && !event.shiftKey) {
                  event.preventDefault();
                  if (ready) onSubmit();
                }
              }}
              placeholder={
                scope === null
                  ? "Add a pricing section, warmer copy, a dark theme…"
                  : "What should change in this block?"
              }
              className="block w-full resize-none rounded-t-lg bg-transparent px-3 pt-2 text-sm text-text outline-none placeholder:text-text-subtle disabled:cursor-not-allowed"
            />
            <div className="flex items-center gap-2 px-2 pb-2">
              {attachments === undefined ? null : (
                <AttachButton
                  compact
                  disabled={disabled}
                  onFiles={attachments.add}
                  {...(attachments.items.length === 0 ? {} : { describedBy: rulesId })}
                />
              )}
              {models ? (
                <div className="-ml-1 min-w-0 flex-1">
                  <ModelPicker
                    placement="above"
                    onError={setModelError}
                    {...(panelHost === null ? {} : { panelHost })}
                  />
                </div>
              ) : (
                <span id={hintId} className="min-w-0 flex-1 truncate text-2xs text-text-subtle">
                  {busy
                    ? ATTACHMENT_UI_COPY.waiting
                    : "Enter to send · Shift + Enter for a new line"}
                </span>
              )}
              <button
                type="submit"
                aria-disabled={!ready}
                className={cn(
                  "inline-flex h-7 shrink-0 items-center gap-1.5 rounded-md px-2.5 text-xs font-medium",
                  !ready
                    ? "cursor-not-allowed bg-surface-2 text-text-subtle"
                    : "bg-accent text-accent-fg hover:bg-accent/90",
                )}
              >
                {sending ? (
                  <RefreshCw className="size-3 motion-safe:animate-spin" aria-hidden="true" />
                ) : null}
                Send
                <CornerDownLeft className="size-3" aria-hidden="true" />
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
          <p id={hintId} className="text-2xs text-text-subtle">
            {busy ? ATTACHMENT_UI_COPY.waiting : "Enter to send · Shift + Enter for a new line"}
          </p>
        ) : null}
        {modelError === null ? null : (
          <p role="alert" className="text-xs text-danger">
            {modelError}
          </p>
        )}
        {gate.reason === null ? null : (
          <p id={reasonId} className="text-xs text-text-muted">
            {gate.reason}
          </p>
        )}
      </form>
    </div>
  );
}
