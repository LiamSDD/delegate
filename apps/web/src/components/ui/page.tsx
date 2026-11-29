import type { ComponentProps, ReactNode } from "react";

import { cn } from "@/lib/utils";

export function PageShell({
  children,
  width = "default",
  className,
  ...rest
}: ComponentProps<"div"> & {
  width?: "default" | "narrow" | "wide";
}) {
  const container = width === "narrow" ? "page-narrow" : width === "wide" ? "page-wide" : "page";
  return (
    <div {...rest} className={cn(container, "page-y stack", className)}>
      {children}
    </div>
  );
}

export function PageHeader({
  eyebrow,
  title,
  description,
  actions,
  meta,
  titleId,
  className,
}: {
  eyebrow?: ReactNode;
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  meta?: ReactNode;
  titleId?: string;
  className?: string;
}) {
  return (
    <header className={cn("flex flex-col gap-4", className)}>
      <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
        <div className="flex min-w-0 flex-col gap-2">
          {eyebrow === undefined ? null : <div className="eyebrow">{eyebrow}</div>}
          <h1 id={titleId} className="title-page break-words">
            {title}
          </h1>
          {description === undefined ? null : (
            <div className="max-w-2xl text-sm text-text-muted sm:text-base">{description}</div>
          )}
        </div>
        {actions === undefined ? null : (
          <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>
        )}
      </div>
      {meta === undefined ? null : (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-text-subtle">
          {meta}
        </div>
      )}
    </header>
  );
}

export function Section({
  id,
  title,
  description,
  actions,
  children,
  className,
}: {
  id?: string;
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section aria-labelledby={id} className={cn("flex min-w-0 flex-col gap-4", className)}>
      <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-2">
        <div className="flex min-w-0 flex-col gap-1">
          <h2 id={id} className="title-section">
            {title}
          </h2>
          {description === undefined ? null : (
            <div className="max-w-2xl text-sm text-text-muted">{description}</div>
          )}
        </div>
        {actions === undefined ? null : (
          <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>
        )}
      </div>
      {children}
    </section>
  );
}

export function EmptyState({
  title,
  description,
  action,
  className,
}: {
  title: ReactNode;
  description?: ReactNode;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "flex flex-col items-center gap-2 rounded-lg border border-dashed border-border-strong bg-surface-2/60 px-6 py-10 text-center",
        className,
      )}
    >
      <p className="title-card">{title}</p>
      {description === undefined ? null : (
        <div className="max-w-sm text-sm text-text-muted">{description}</div>
      )}
      {action === undefined ? null : <div className="mt-2">{action}</div>}
    </div>
  );
}

export function Stat({
  label,
  value,
  hint,
  className,
}: {
  label: ReactNode;
  value: ReactNode;
  hint?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("card flex min-w-0 flex-col gap-1 p-4", className)}>
      <span className="eyebrow">{label}</span>
      <span className="text-xl font-semibold tracking-heading text-text tabular">{value}</span>
      {hint === undefined ? null : <span className="text-xs text-text-subtle">{hint}</span>}
    </div>
  );
}
