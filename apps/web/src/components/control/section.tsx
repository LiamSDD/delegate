import type { ReactNode } from "react";

import type { Tone } from "@/components/run/primitives";
import { cn } from "@/lib/utils";

const BADGE_TONE: Record<Tone, string> = {
  neutral: "badge",
  accent: "badge badge-accent",
  success: "badge badge-success",
  warning: "badge badge-warning",
  danger: "badge badge-danger",
};

export function toneBadge(tone: Tone): string {
  return BADGE_TONE[tone];
}

export function ControlSection({
  id,
  label,
  title,
  aside,
  children,
}: {
  id: string;
  label: string;
  title: string;
  aside?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section
      aria-labelledby={id}
      className="flex scroll-mt-28 flex-col gap-4 border-t border-border pt-6"
    >
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-2">
        <div className="flex min-w-0 flex-col gap-1">
          <p className="eyebrow">{label}</p>
          <h2 id={id} className="font-serif text-xl tracking-heading text-balance text-text">
            {title}
          </h2>
        </div>
        {aside}
      </div>
      {children}
    </section>
  );
}

export function EmptyState({
  title,
  children,
  action,
  className,
}: {
  title: string;
  children: ReactNode;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div
      data-empty-state=""
      className={cn(
        "flex flex-col items-start gap-1 rounded-lg border border-dashed border-border-strong px-4 py-6",
        className,
      )}
    >
      <p className="text-sm font-medium text-text">{title}</p>
      <div className="max-w-2xl text-sm text-text-muted text-pretty">{children}</div>
      {action === undefined ? null : <div className="mt-3">{action}</div>}
    </div>
  );
}

export function Fact({
  label,
  children,
  className,
}: {
  label: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("flex min-w-0 flex-col gap-0.5", className)}>
      <dt className="eyebrow">{label}</dt>
      <dd className="min-w-0 text-sm break-words text-text tabular">{children}</dd>
    </div>
  );
}

export const textLink = "link underline decoration-accent/40 hover:decoration-accent";
