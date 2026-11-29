"use client";

import { ATTACHMENT_COPY, type FileUsed } from "@delegate/studio";
import { FileText, Paperclip, X } from "lucide-react";
import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type ClipboardEvent,
  type DragEvent,
  type ReactNode,
} from "react";

import type { StudioClient } from "@/lib/studio/api-client";
import {
  admissionProblem,
  attachmentMeta,
  attachmentRefs,
  attachmentStatus,
  attachmentsBusy,
  fileUsedStatus,
  type AttachmentItem,
} from "@/lib/studio/attachments";
import { formatBytes } from "@/lib/studio/labels";
import { cn } from "@/lib/utils";

import { badgeClass } from "./notice";

export function useAttachments(client: Pick<StudioClient, "uploadAttachment">) {
  const [items, setItems] = useState<AttachmentItem[]>([]);
  const counter = useRef(0);
  const itemsRef = useRef<AttachmentItem[]>([]);
  useEffect(() => {
    itemsRef.current = items;
  }, [items]);

  const update = useCallback((key: string, next: AttachmentItem["state"]) => {
    setItems((current) =>
      current.map((item) => (item.key === key ? { ...item, state: next } : item)),
    );
  }, []);

  const add = useCallback(
    (files: readonly File[]) => {
      const accepted: AttachmentItem[] = [];
      const uploads: { key: string; file: File }[] = [];
      for (const file of files) {
        counter.current += 1;
        const key = `attachment-${String(counter.current)}`;
        const problem = admissionProblem([...itemsRef.current, ...accepted], file);
        const item: AttachmentItem = {
          key,
          name: file.name,
          size: file.size,
          state: problem === null ? { kind: "reading" } : { kind: "failed", reason: problem },
        };
        accepted.push(item);
        if (problem === null) uploads.push({ key, file });
      }
      if (accepted.length === 0) return;
      itemsRef.current = [...itemsRef.current, ...accepted];
      setItems((current) => [...current, ...accepted]);
      for (const { key, file } of uploads)
        void client.uploadAttachment(file).then((result) => {
          update(
            key,
            result.ok
              ? { kind: "ready", attachment: result.data.attachment }
              : { kind: "failed", reason: result.error.message },
          );
        });
    },
    [client, update],
  );

  const remove = useCallback((key: string) => {
    itemsRef.current = itemsRef.current.filter((item) => item.key !== key);
    setItems((current) => current.filter((item) => item.key !== key));
  }, []);

  const clear = useCallback(() => {
    itemsRef.current = [];
    setItems([]);
  }, []);

  return { items, add, remove, clear, refs: attachmentRefs(items), busy: attachmentsBusy(items) };
}

export function filesFrom(list: FileList | null | undefined): File[] {
  return list === null || list === undefined ? [] : Array.from(list);
}

export function useFileDrop(onFiles: (files: File[]) => void, disabled = false) {
  const [dragging, setDragging] = useState(false);
  const depth = useRef(0);
  const carriesFiles = (event: DragEvent) => event.dataTransfer.types.includes("Files");
  return {
    dragging,
    handlers: {
      onDragEnter: (event: DragEvent) => {
        if (disabled || !carriesFiles(event)) return;
        event.preventDefault();
        depth.current += 1;
        setDragging(true);
      },
      onDragOver: (event: DragEvent) => {
        if (disabled || !carriesFiles(event)) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = "copy";
      },
      onDragLeave: (event: DragEvent) => {
        if (disabled || !carriesFiles(event)) return;
        depth.current = Math.max(0, depth.current - 1);
        if (depth.current === 0) setDragging(false);
      },
      onDrop: (event: DragEvent) => {
        if (disabled || !carriesFiles(event)) return;
        event.preventDefault();
        depth.current = 0;
        setDragging(false);
        onFiles(filesFrom(event.dataTransfer.files));
      },
      onPaste: (event: ClipboardEvent) => {
        if (disabled) return;
        const files = filesFrom(event.clipboardData.files);
        if (files.length === 0) return;
        if (event.clipboardData.getData("text/plain") === "") event.preventDefault();
        onFiles(files);
      },
    },
  };
}

export function AttachButton({
  onFiles,
  disabled,
  describedBy,
  compact = false,
  collapse = false,
}: {
  onFiles: (files: File[]) => void;
  disabled?: boolean;
  describedBy?: string;
  compact?: boolean;
  collapse?: boolean;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const id = useId();
  return (
    <>
      <input
        ref={inputRef}
        id={id}
        type="file"
        multiple
        className="sr-only"
        tabIndex={-1}
        aria-hidden="true"
        onChange={(event) => {
          const files = filesFrom(event.target.files);
          event.target.value = "";
          if (files.length > 0) onFiles(files);
        }}
      />
      <button
        type="button"
        disabled={disabled}
        aria-describedby={describedBy}
        aria-label="Attach files"
        title={ATTACHMENT_COPY.rules}
        onClick={() => inputRef.current?.click()}
        className={cn(
          "btn btn-ghost btn-sm",
          compact ? "btn-icon" : collapse ? "w-8 px-0 @md:w-auto @md:px-2.5" : "px-2.5",
        )}
      >
        <Paperclip className="size-4" aria-hidden="true" />
        {compact ? null : (
          <span className={collapse ? "hidden @md:inline" : undefined}>Attach</span>
        )}
      </button>
    </>
  );
}

export function AttachmentChips({
  items,
  onRemove,
  rulesId,
  quietRules = false,
}: {
  items: readonly AttachmentItem[];
  onRemove: (key: string) => void;
  rulesId?: string;
  quietRules?: boolean;
}) {
  if (items.length === 0) return null;
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <ul aria-label="Attached files" className="stagger flex min-w-0 flex-wrap gap-1.5">
        {items.map((item) => {
          const status = attachmentStatus(item);
          return (
            <li
              key={item.key}
              className="flex max-w-full min-w-0 items-start gap-2 rounded-lg border border-border bg-surface-2 py-1.5 pr-1 pl-2.5 @md:max-w-sm"
            >
              <FileText className="mt-0.5 size-4 shrink-0 text-text-subtle" aria-hidden="true" />
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <span className="flex min-w-0 items-baseline gap-2">
                  <span className="truncate text-xs font-medium text-text" title={item.name}>
                    {item.name}
                  </span>
                  <span className="shrink-0 text-2xs text-text-subtle tabular">
                    {attachmentMeta(item)}
                  </span>
                </span>
                <span role="status" aria-live="polite" className="flex min-w-0 flex-col gap-1">
                  <span
                    className={cn(
                      badgeClass(status.tone),
                      "h-auto min-h-5 self-start py-0.5 whitespace-normal",
                    )}
                  >
                    {item.state.kind === "reading" ? (
                      <span
                        className="size-1.5 shrink-0 rounded-full bg-current motion-safe:animate-pulse"
                        aria-hidden="true"
                      />
                    ) : null}
                    {status.label}
                  </span>
                  {status.detail === undefined ? null : (
                    <span className="text-xs text-text-muted text-pretty">{status.detail}</span>
                  )}
                </span>
              </div>
              <button
                type="button"
                onClick={() => {
                  onRemove(item.key);
                }}
                aria-label={`Remove ${item.name}`}
                className="btn btn-ghost btn-xs btn-icon"
              >
                <X className="size-3.5" aria-hidden="true" />
              </button>
            </li>
          );
        })}
      </ul>
      <p id={rulesId} className={quietRules ? "sr-only" : "text-xs text-text-subtle text-pretty"}>
        {ATTACHMENT_COPY.rules} {ATTACHMENT_COPY.untrusted}
      </p>
    </div>
  );
}

export function DropOverlay({ active, children }: { active: boolean; children: ReactNode }) {
  return (
    <div className="relative">
      {children}
      {active ? (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 flex animate-fade-in items-center justify-center rounded-xl border-2 border-dashed border-accent bg-accent-soft/90 text-sm font-medium text-accent"
        >
          Drop files to attach them
        </div>
      ) : null}
    </div>
  );
}

export function FilesUsedList({ files }: { files: readonly FileUsed[] }) {
  if (files.length === 0) return null;
  return (
    <div className="flex flex-col gap-2 border-t border-border pt-2.5">
      <p className="eyebrow">Files used</p>
      <ul className="stagger flex flex-col gap-2">
        {files.map((file) => {
          const status = fileUsedStatus(file);
          return (
            <li key={file.sha256} className="flex min-w-0 flex-col gap-1 text-xs">
              <span className="flex min-w-0 items-baseline gap-2">
                <span className="truncate font-medium text-text" title={file.name}>
                  {file.name}
                </span>
                <span className="shrink-0 text-text-subtle tabular">
                  {file.format} · {formatBytes(file.bytes)}
                </span>
              </span>
              <span className="flex flex-wrap items-center gap-1.5">
                <span
                  className={cn(badgeClass(status.tone), "h-auto min-h-5 py-0.5 whitespace-normal")}
                >
                  {status.label}
                </span>
                {file.injectionSuspected ? (
                  <span className={badgeClass("warning")}>Instructions to an AI left out</span>
                ) : null}
              </span>
              {status.detail === undefined ? null : (
                <span className="text-text-muted text-pretty">{status.detail}</span>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
