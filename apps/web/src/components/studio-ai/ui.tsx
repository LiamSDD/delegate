import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

export const buttonClass =
  "inline-flex h-8 shrink-0 items-center justify-center gap-1.5 rounded-md border border-border bg-surface px-3 text-sm font-medium text-text shadow-sm transition-colors hover:border-border-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus disabled:cursor-not-allowed disabled:opacity-60";

export const primaryClass =
  "inline-flex h-8 shrink-0 items-center justify-center gap-1.5 rounded-md bg-accent px-3 text-sm font-medium text-accent-fg transition-colors hover:bg-accent/90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus disabled:cursor-not-allowed disabled:opacity-60";

export const quietClass =
  "inline-flex h-7 shrink-0 items-center gap-1 rounded-md px-2 text-xs font-medium text-text-muted transition-colors hover:bg-surface-2 hover:text-text focus-visible:outline-2 focus-visible:outline-focus disabled:cursor-not-allowed disabled:opacity-60";

export const fieldClass =
  "w-full min-w-0 rounded-md border border-border bg-surface px-2.5 py-1.5 text-sm text-text placeholder:text-text-subtle focus-visible:border-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/25";

export const labelClass = "font-mono text-2xs tracking-label text-text-subtle uppercase";

export function Section({
  title,
  aside,
  children,
  id,
}: {
  title: string;
  aside?: ReactNode;
  children: ReactNode;
  id: string;
}) {
  return (
    <section
      aria-labelledby={id}
      className="flex min-w-0 flex-col gap-3 border-t border-border pt-4 first:border-t-0 first:pt-0"
    >
      <header className="flex items-baseline justify-between gap-3">
        <h3 id={id} className="text-sm font-medium text-text">
          {title}
        </h3>
        {aside}
      </header>
      {children}
    </section>
  );
}

export function Notice({
  tone,
  title,
  children,
}: {
  tone: "neutral" | "warning" | "danger" | "success";
  title: string;
  children?: ReactNode;
}) {
  return (
    <div
      role={tone === "danger" || tone === "warning" ? "status" : undefined}
      className={cn(
        "flex flex-col gap-1 rounded-md border px-3 py-2.5 text-sm",
        tone === "neutral" && "border-border bg-surface-2 text-text-muted",
        tone === "warning" && "border-warning/30 bg-warning-soft text-text",
        tone === "danger" && "border-danger/30 bg-danger-soft text-text",
        tone === "success" && "border-success/30 bg-success-soft text-text",
      )}
    >
      <p className="font-medium text-text">{title}</p>
      {children === undefined ? null : (
        <div className="text-text-muted text-pretty">{children}</div>
      )}
    </div>
  );
}

export function Meter({ used, limit, label }: { used: number; limit: number; label: string }) {
  const share = limit === 0 ? 0 : Math.min(1, used / limit);
  return (
    <div
      role="meter"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={limit}
      aria-valuenow={Math.min(used, limit)}
      aria-valuetext={`${String(used)} of ${String(limit)}`}
      className="h-1.5 w-full overflow-hidden rounded-full bg-surface-2"
    >
      <div
        className={cn("h-full rounded-full", share >= 1 ? "bg-warning" : "bg-accent")}
        style={{ width: `${String(Math.round(share * 100))}%` }}
      />
    </div>
  );
}
