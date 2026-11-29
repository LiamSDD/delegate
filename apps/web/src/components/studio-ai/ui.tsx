import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

export const buttonClass = "btn btn-secondary btn-sm";

export const primaryClass = "btn btn-primary btn-sm";

export const quietClass = "btn btn-ghost btn-xs";

export const fieldClass = "field";

export const labelClass = "field-label";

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
      className="flex min-w-0 flex-col gap-3 border-t border-border pt-5 first:border-t-0 first:pt-0"
    >
      <header className="flex min-w-0 items-center justify-between gap-3">
        <h3 id={id} className="title-card min-w-0 break-words">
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
        "flex min-w-0 animate-fade-in flex-col gap-1 rounded-lg border px-3 py-2.5 text-sm break-words",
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
      className="h-1.5 w-full overflow-hidden rounded-full bg-surface-3"
    >
      <div
        className={cn("h-full rounded-full", share >= 1 ? "bg-warning" : "bg-accent")}
        style={{ width: `${String(Math.round(share * 100))}%` }}
      />
    </div>
  );
}
