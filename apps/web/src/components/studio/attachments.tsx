"use client";

import { ATTACHMENT_COPY, type AttachmentKind, type FileUsed } from "@delegate/studio";
import {
  File as FileIcon,
  FileArchive,
  FileImage,
  FileSpreadsheet,
  FileText,
  Paperclip,
  Presentation,
  RefreshCw,
  X,
} from "lucide-react";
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
  attachmentKind,
  attachmentMeta,
  attachmentRefs,
  attachmentStatus,
  attachmentsBusy,
  fileUsedStatus,
  type AttachmentItem,
} from "@/lib/studio/attachments";
import { formatBytes } from "@/lib/studio/labels";
import { cn } from "@/lib/utils";

import { Chip } from "../run/primitives";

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
}: {
  onFiles: (files: File[]) => void;
  disabled?: boolean;
  describedBy?: string;
  compact?: boolean;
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
          "inline-flex shrink-0 items-center justify-center gap-1.5 rounded-md text-text-muted transition-colors hover:bg-surface-2 hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus disabled:cursor-not-allowed disabled:opacity-60",
          compact ? "size-7" : "h-8 px-2 text-sm",
        )}
      >
        <Paperclip className={compact ? "size-3.5" : "size-4"} aria-hidden="true" />
        {compact ? null : <span className="hidden sm:inline">Attach</span>}
      </button>
    </>
  );
}

const KIND_ICON: Record<AttachmentKind, typeof FileIcon> = {
  text: FileText,
  document: FileText,
  spreadsheet: FileSpreadsheet,
  slides: Presentation,
  archive: FileArchive,
  image: FileImage,
  other: FileIcon,
};

function KindIcon({ kind }: { kind: AttachmentKind | null }) {
  const Icon = kind === null ? FileIcon : KIND_ICON[kind];
  return <Icon className="size-4 shrink-0 text-text-subtle" aria-hidden="true" />;
}

export function AttachmentChips({
  items,
  onRemove,
  rulesId,
}: {
  items: readonly AttachmentItem[];
  onRemove: (key: string) => void;
  rulesId?: string;
}) {
  if (items.length === 0) return null;
  return (
    <div className="flex flex-col gap-2">
      <ul aria-label="Attached files" className="flex flex-wrap gap-2">
        {items.map((item) => {
          const status = attachmentStatus(item);
          return (
            <li
              key={item.key}
              className="flex w-full min-w-0 items-start gap-2 rounded-lg border border-border bg-surface px-2.5 py-2 sm:w-auto sm:max-w-sm"
            >
              <KindIcon kind={attachmentKind(item)} />
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <span className="truncate text-sm font-medium text-text" title={item.name}>
                  {item.name}
                </span>
                <span className="font-mono text-2xs text-text-subtle tabular">
                  {attachmentMeta(item)}
                </span>
                <span role="status" aria-live="polite" className="flex min-w-0 flex-col gap-1">
                  <Chip tone={status.tone} className="self-start whitespace-normal h-auto py-0.5">
                    {item.state.kind === "reading" ? (
                      <RefreshCw className="size-3 motion-safe:animate-spin" aria-hidden="true" />
                    ) : null}
                    {status.label}
                  </Chip>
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
                className="-mr-1 inline-flex size-7 shrink-0 items-center justify-center rounded text-text-subtle hover:bg-surface-2 hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
              >
                <X className="size-3.5" aria-hidden="true" />
              </button>
            </li>
          );
        })}
      </ul>
      <p id={rulesId} className="text-xs text-text-subtle text-pretty">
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
          className="pointer-events-none absolute inset-0 flex items-center justify-center rounded-xl border-2 border-dashed border-accent bg-accent-soft/80 text-sm font-medium text-accent"
        >
          <Paperclip className="mr-2 size-4" aria-hidden="true" />
          Drop files to attach them
        </div>
      ) : null}
    </div>
  );
}

export function FilesUsedList({ files }: { files: readonly FileUsed[] }) {
  if (files.length === 0) return null;
  return (
    <div className="flex flex-col gap-1.5 border-t border-border pt-2">
      <p className="font-mono text-2xs tracking-label text-text-subtle uppercase">Files used</p>
      <ul className="flex flex-col gap-1.5">
        {files.map((file) => {
          const status = fileUsedStatus(file);
          return (
            <li key={file.sha256} className="flex min-w-0 flex-col gap-0.5 text-xs">
              <span className="flex min-w-0 items-center gap-1.5">
                <KindIcon kind={file.kind} />
                <span className="truncate font-medium text-text" title={file.name}>
                  {file.name}
                </span>
                <span className="shrink-0 font-mono text-2xs text-text-subtle tabular">
                  {file.format} · {formatBytes(file.bytes)}
                </span>
              </span>
              <span className="flex flex-wrap items-center gap-1.5 pl-5.5">
                <Chip tone={status.tone} className="h-auto whitespace-normal py-0.5">
                  {status.label}
                </Chip>
                {file.injectionSuspected ? (
                  <Chip tone="warning">Instructions to an AI left out</Chip>
                ) : null}
              </span>
              {status.detail === undefined ? null : (
                <span className="pl-5.5 text-text-muted text-pretty">{status.detail}</span>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
