import { Check, ChevronLeft, ChevronRight } from "lucide-react";
import Link from "next/link";
import { type ReactNode } from "react";

import { cn } from "@/lib/utils";

export const ITEM_SELECTOR =
  '[role="menuitem"]:not([aria-disabled="true"]),[role="menuitemradio"]:not([aria-disabled="true"])';

const itemClass =
  "menu-item min-h-9 gap-3 outline-none select-none focus-visible:bg-surface-2 aria-checked:font-medium aria-disabled:hover:bg-transparent";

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
          <span className="truncate text-xs text-text-subtle">{detail}</span>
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
          <span className="truncate text-xs font-normal text-text-subtle">{detail}</span>
        )}
      </span>
      <Check
        className={cn("size-4 shrink-0 text-text", checked ? "opacity-100" : "opacity-0")}
        strokeWidth={2.25}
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
  return <kbd className="kbd shrink-0 tabular">{value}</kbd>;
}

export function Separator() {
  return <div role="separator" className="-mx-1.25 my-1 h-px bg-border" />;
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
        className="eyebrow flex min-w-0 items-baseline gap-2 px-2.5 pt-2.5 pb-1"
      >
        <span className="truncate">{heading}</span>
        {status === undefined || status === null ? null : (
          <span
            className={cn(
              "ml-auto shrink-0 font-normal",
              statusTone === "danger" ? "text-danger" : "text-text-subtle",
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
        "mb-1 rounded-md px-2.5 py-2 text-xs text-pretty",
        tone === "error"
          ? "border border-danger/30 bg-danger-soft text-danger"
          : "bg-surface-2 text-text-muted",
      )}
    >
      {children}
    </p>
  );
}
