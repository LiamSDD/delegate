import { Check, ChevronLeft, ChevronRight } from "lucide-react";
import Link from "next/link";
import { type ReactNode } from "react";

import { cn } from "@/lib/utils";

export const ITEM_SELECTOR =
  '[role="menuitem"]:not([aria-disabled="true"]),[role="menuitemradio"]:not([aria-disabled="true"])';

const itemClass =
  "flex min-h-9 w-full items-center gap-3 rounded-md px-2.5 py-1.5 text-left text-sm text-text outline-none select-none hover:bg-surface-2 focus-visible:bg-surface-2 aria-disabled:cursor-not-allowed aria-disabled:text-text-subtle aria-disabled:hover:bg-transparent";

export function MenuItem({
  children,
  detail,
  onSelect,
  shortcut,
  submenu,
  disabled,
  dataView,
}: {
  children: ReactNode;
  detail?: ReactNode;
  onSelect: () => void;
  shortcut?: number | null;
  submenu?: boolean;
  disabled?: boolean;
  dataView?: string;
}) {
  return (
    <button
      type="button"
      role="menuitem"
      tabIndex={-1}
      aria-haspopup={submenu === true ? "menu" : undefined}
      aria-disabled={disabled === true ? "true" : undefined}
      data-shortcut={shortcut ?? undefined}
      data-view={dataView}
      onClick={() => {
        if (disabled !== true) onSelect();
      }}
      className={itemClass}
    >
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate">{children}</span>
        {detail === undefined ? null : (
          <span className="truncate text-xs text-text-muted">{detail}</span>
        )}
      </span>
      {shortcut === undefined || shortcut === null ? null : <Shortcut value={shortcut} />}
      {submenu === true ? (
        <ChevronRight
          className="size-4 shrink-0 text-text-subtle"
          strokeWidth={1.75}
          aria-hidden="true"
        />
      ) : null}
    </button>
  );
}

export function RadioItem({
  children,
  detail,
  checked,
  onSelect,
  shortcut,
  disabled,
}: {
  children: ReactNode;
  detail?: ReactNode;
  checked: boolean;
  onSelect: () => void;
  shortcut?: number | null;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="menuitemradio"
      tabIndex={-1}
      aria-checked={checked}
      aria-disabled={disabled === true ? "true" : undefined}
      data-shortcut={shortcut ?? undefined}
      onClick={() => {
        if (disabled !== true) onSelect();
      }}
      className={itemClass}
    >
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate">{children}</span>
        {detail === undefined ? null : (
          <span className="truncate text-xs text-text-muted">{detail}</span>
        )}
      </span>
      <Check
        className={cn("size-4 shrink-0 text-accent", checked ? "opacity-100" : "opacity-0")}
        strokeWidth={2}
        aria-hidden="true"
      />
      {shortcut === undefined || shortcut === null ? null : <Shortcut value={shortcut} />}
    </button>
  );
}

export function LinkItem({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link href={href} role="menuitem" tabIndex={-1} className={itemClass}>
      <span className="min-w-0 flex-1 truncate">{children}</span>
    </Link>
  );
}

export function BackItem({ label, onBack }: { label: string; onBack: () => void }) {
  return (
    <button
      type="button"
      role="menuitem"
      tabIndex={-1}
      onClick={onBack}
      className={cn(itemClass, "font-medium")}
    >
      <ChevronLeft
        className="size-4 shrink-0 text-text-subtle"
        strokeWidth={1.75}
        aria-hidden="true"
      />
      <span className="min-w-0 flex-1 truncate">{label}</span>
    </button>
  );
}

function Shortcut({ value }: { value: number }) {
  return (
    <kbd className="inline-flex h-5 min-w-5 shrink-0 items-center justify-center rounded-xs border border-border bg-surface-2 px-1 font-mono text-2xs text-text-subtle">
      {value}
    </kbd>
  );
}

export function Separator() {
  return <div role="separator" className="-mx-1.5 my-1.5 h-px bg-border" />;
}

export function Group({
  id,
  heading,
  status,
  statusTone = "danger",
  children,
}: {
  id: string;
  heading: string;
  status?: string | null;
  statusTone?: "danger" | "muted";
  children: ReactNode;
}) {
  return (
    <div role="group" aria-labelledby={id}>
      <div
        id={id}
        role="presentation"
        className="flex items-baseline gap-2 px-2.5 pt-2 pb-1 font-mono text-2xs tracking-label text-text-subtle uppercase"
      >
        <span className="truncate">{heading}</span>
        {status === undefined || status === null ? null : (
          <span
            className={cn(
              "shrink-0 tracking-normal normal-case",
              statusTone === "danger" ? "text-danger" : "text-text-muted",
            )}
          >
            {status}
          </span>
        )}
      </div>
      {children}
    </div>
  );
}

export function Note({
  tone = "muted",
  children,
}: {
  tone?: "muted" | "error";
  children: ReactNode;
}) {
  return (
    <p
      role={tone === "error" ? "alert" : "status"}
      className={cn(
        "mx-1 mb-1.5 rounded-md px-2.5 py-2 text-xs text-pretty",
        tone === "error"
          ? "border border-danger/40 bg-danger-soft text-danger"
          : "bg-surface-2 text-text-muted",
      )}
    >
      {children}
    </p>
  );
}
