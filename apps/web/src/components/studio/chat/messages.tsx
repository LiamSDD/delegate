"use client";

import { AlertCircle, Check, ChevronRight, Copy, X } from "lucide-react";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";

import { cn } from "@/lib/utils";

export type StepStatus = "pending" | "running" | "done" | "warning" | "failed";

const HOVER_ROW =
  "flex h-7 min-w-0 items-center gap-0.5 opacity-0 transition-opacity duration-150 group-hover/msg:opacity-100 group-focus-within/msg:opacity-100 [@media(hover:none)]:opacity-100";

export function useCopy(): [boolean, (text: string) => void] {
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (timer.current !== null) clearTimeout(timer.current);
    },
    [],
  );
  const copy = (text: string) => {
    void navigator.clipboard
      .writeText(text)
      .then(() => {
        setCopied(true);
        if (timer.current !== null) clearTimeout(timer.current);
        timer.current = setTimeout(() => {
          setCopied(false);
        }, 1_500);
      })
      .catch(() => undefined);
  };
  return [copied, copy];
}

export function MessageAction({
  label,
  onClick,
  disabled = false,
  children,
}: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onClick}
      className="btn btn-ghost btn-xs btn-icon text-text-subtle hover:text-text [&_svg]:size-3.5"
    >
      {children}
    </button>
  );
}

export function CopyAction({ text, label = "Copy" }: { text: string; label?: string }) {
  const [copied, copy] = useCopy();
  return (
    <MessageAction
      label={copied ? "Copied" : label}
      onClick={() => {
        copy(text);
      }}
    >
      {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
    </MessageAction>
  );
}

export function UserMessage({
  text,
  time,
  timeTitle,
  actions,
  children,
}: {
  text: string;
  time?: string | null;
  timeTitle?: string;
  actions?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className="group/msg flex min-w-0 flex-col items-end gap-1.5">
      <div className="flex w-full min-w-0 items-end justify-end gap-1">
        <div className={cn(HOVER_ROW, "shrink-0")}>
          {time === undefined || time === null ? null : (
            <span title={timeTitle} className="px-1 text-xs text-text-subtle tabular">
              {time}
            </span>
          )}
          {actions}
          <CopyAction text={text} label="Copy message" />
        </div>
        <p className="max-w-[min(85%,34rem)] min-w-0 rounded-2xl rounded-br-md bg-surface-2 px-3.5 py-2 text-sm leading-6 break-words whitespace-pre-wrap text-text">
          {text}
        </p>
      </div>
      {children}
    </div>
  );
}

export function SystemLine({
  children,
  time,
  timeTitle,
}: {
  children: ReactNode;
  time?: string | null;
  timeTitle?: string;
}) {
  return (
    <p className="flex min-w-0 items-center gap-2 text-xs text-text-muted">
      <span aria-hidden="true" className="h-px w-4 shrink-0 bg-border" />
      <span className="min-w-0 text-pretty">{children}</span>
      {time === undefined || time === null ? null : (
        <span title={timeTitle} className="shrink-0 text-text-subtle tabular">
          {time}
        </span>
      )}
    </p>
  );
}

export function AssistantMessage({
  children,
  actions,
  meta,
  busy = false,
}: {
  children: ReactNode;
  actions?: ReactNode;
  meta?: ReactNode;
  busy?: boolean;
}) {
  return (
    <div
      className="group/msg flex min-w-0 flex-col gap-1.5"
      aria-busy={busy ? true : undefined}
      aria-live={busy ? "polite" : undefined}
    >
      {children}
      {actions === undefined && meta === undefined ? null : (
        <div className={cn(HOVER_ROW, "-ml-1.5", busy ? "opacity-100" : "")}>
          {actions}
          {meta === undefined ? null : (
            <span className="ml-1 min-w-0 truncate text-xs text-text-subtle">{meta}</span>
          )}
        </div>
      )}
    </div>
  );
}

export function StepIcon({ status }: { status: StepStatus }) {
  return (
    <span className="flex size-4 shrink-0 items-center justify-center" aria-hidden="true">
      {status === "running" ? (
        <span className="size-3.5 rounded-full border-[1.5px] border-accent/20 border-t-accent motion-safe:animate-spin" />
      ) : status === "done" ? (
        <Check className="size-3.5 text-text-subtle" strokeWidth={2.25} />
      ) : status === "warning" ? (
        <AlertCircle className="size-3.5 text-warning" strokeWidth={2.25} />
      ) : status === "failed" ? (
        <X className="size-3.5 text-danger" strokeWidth={2.25} />
      ) : (
        <span className="size-1.5 rounded-full bg-border-strong" />
      )}
    </span>
  );
}

const STEP_TEXT: Record<StepStatus, string> = {
  pending: "text-text-subtle",
  running: "text-text",
  done: "text-text-muted",
  warning: "text-text-muted",
  failed: "text-danger",
};

export function StepLine({
  status,
  children,
  aside,
  detail,
}: {
  status: StepStatus;
  children: ReactNode;
  aside?: ReactNode;
  detail?: ReactNode;
}) {
  return (
    <li className="flex min-w-0 flex-col py-1">
      <div className="flex min-w-0 items-center gap-2.5 text-sm leading-5">
        <StepIcon status={status} />
        <span className={cn("min-w-0 flex-1 break-words", STEP_TEXT[status])}>
          {children}
          <span className="sr-only">: {status}</span>
        </span>
        {aside}
      </div>
      {detail === undefined || detail === null ? null : (
        <div className="mt-1.5 ml-6.5 min-w-0">{detail}</div>
      )}
    </li>
  );
}

export function WorkBlock({
  status,
  summary,
  aside,
  defaultOpen = false,
  children,
}: {
  status: StepStatus;
  summary: ReactNode;
  aside?: ReactNode;
  defaultOpen?: boolean;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const bodyId = useId();
  return (
    <div className="min-w-0 rounded-xl border border-border bg-surface">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={bodyId}
        onClick={() => {
          setOpen((current) => !current);
        }}
        className="flex w-full min-w-0 items-center gap-2.5 rounded-xl px-3 py-2 text-left text-sm transition-colors duration-150 hover:bg-surface-2/60"
      >
        <StepIcon status={status} />
        <span className="min-w-0 flex-1 truncate text-text-muted">{summary}</span>
        {aside}
        <ChevronRight
          aria-hidden="true"
          className={cn(
            "size-4 shrink-0 text-text-subtle transition-transform duration-200 ease-out",
            open ? "rotate-90" : "",
          )}
        />
      </button>
      <div
        id={bodyId}
        inert={!open}
        className={cn(
          "grid transition-[grid-template-rows] duration-200 ease-out",
          open ? "grid-rows-[1fr]" : "grid-rows-[0fr]",
        )}
      >
        <div className="min-h-0 overflow-hidden">
          <div className="flex min-w-0 flex-col gap-2 border-t border-border px-3 pt-1.5 pb-2.5">
            {children}
          </div>
        </div>
      </div>
    </div>
  );
}

export function ThinkingLine({ children }: { children: ReactNode }) {
  return (
    <p role="status" className="flex items-center gap-2.5 py-0.5 text-sm text-text-muted">
      <StepIcon status="running" />
      <span className="min-w-0 break-words">{children}</span>
    </p>
  );
}

export function InlineError({
  title,
  children,
  details,
  actions,
  tone = "danger",
}: {
  title: string;
  children?: ReactNode;
  details?: string | null;
  actions?: ReactNode;
  tone?: "danger" | "neutral";
}) {
  return (
    <div
      role={tone === "danger" ? "alert" : "status"}
      className={cn(
        "flex min-w-0 animate-fade-in gap-2.5 rounded-xl border px-3 py-2.5 text-sm",
        tone === "danger" ? "border-danger/20 bg-danger-soft/50" : "border-border bg-surface",
      )}
    >
      {tone === "danger" ? (
        <AlertCircle className="mt-0.5 size-4 shrink-0 text-danger" aria-hidden="true" />
      ) : (
        <span
          className="mt-0.5 flex size-4 shrink-0 items-center justify-center"
          aria-hidden="true"
        >
          <span className="size-1.5 rounded-full bg-text-subtle" />
        </span>
      )}
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <p className="font-medium text-text">{title}</p>
        {children === undefined ? null : (
          <div className="break-words text-text-muted text-pretty">{children}</div>
        )}
        {details === undefined || details === null || details === "" ? null : (
          <details className="group/details text-xs text-text-subtle">
            <summary className="w-fit cursor-pointer rounded-sm select-none hover:text-text-muted">
              Show details
            </summary>
            <pre className="mt-1.5 max-h-40 overflow-auto rounded-md bg-surface-2 p-2 font-mono text-2xs break-words whitespace-pre-wrap">
              {details}
            </pre>
          </details>
        )}
        {actions === undefined ? null : (
          <div className="mt-1 flex flex-wrap items-center gap-1.5">{actions}</div>
        )}
      </div>
    </div>
  );
}

export function Suggestions({
  items,
  onPick,
  onDismiss,
}: {
  items: readonly string[];
  onPick: (text: string) => void;
  onDismiss?: () => void;
}) {
  if (items.length === 0) return null;
  return (
    <div className="flex min-w-0 animate-fade-in items-center gap-1.5">
      <ul
        aria-label="Suggestions"
        className="flex min-w-0 flex-1 gap-1.5 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {items.map((item) => (
          <li key={item} className="shrink-0">
            <button
              type="button"
              onClick={() => {
                onPick(item);
              }}
              className="h-7 rounded-lg border border-border bg-surface px-2.5 text-xs text-text-muted transition-colors duration-150 hover:border-border-strong hover:text-text"
            >
              {item}
            </button>
          </li>
        ))}
      </ul>
      {onDismiss === undefined ? null : (
        <MessageAction label="Hide suggestions" onClick={onDismiss}>
          <X aria-hidden="true" />
        </MessageAction>
      )}
    </div>
  );
}

export function EmptyChat({
  title,
  body,
  items,
  onPick,
}: {
  title: string;
  body: string;
  items: readonly string[];
  onPick: (text: string) => void;
}) {
  return (
    <div className="flex min-h-full flex-1 animate-fade-in flex-col items-center justify-center gap-5 px-2 py-10 text-center">
      <div className="flex flex-col gap-2">
        <h2 className="font-serif text-2xl leading-tight text-text">{title}</h2>
        <p className="mx-auto max-w-xs text-sm text-text-muted text-pretty">{body}</p>
      </div>
      <ul className="flex w-full max-w-sm flex-col gap-1.5">
        {items.map((item) => (
          <li key={item}>
            <button
              type="button"
              onClick={() => {
                onPick(item);
              }}
              className="w-full rounded-lg border border-border bg-surface px-3 py-2 text-left text-sm text-text-muted transition-colors duration-150 hover:border-border-strong hover:text-text"
            >
              {item}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
