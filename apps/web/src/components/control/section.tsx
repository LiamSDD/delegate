import type { ReactNode } from "react";

import type { Tone } from "@/components/run/primitives";
import { Section } from "@/components/ui/page";
import { cn } from "@/lib/utils";

const BADGE_TONE: Record<Tone, string> = {
  neutral: "badge",
  accent: "badge badge-accent",
  success: "badge badge-success",
  warning: "badge badge-warning",
  danger: "badge badge-danger",
};

const TEXT_TONE: Record<Tone, string> = {
  neutral: "text-text-subtle",
  accent: "text-accent",
  success: "text-success",
  warning: "text-warning",
  danger: "text-danger",
};

export function toneBadge(tone: Tone): string {
  return BADGE_TONE[tone];
}

export function toneText(tone: Tone): string {
  return TEXT_TONE[tone];
}

export function ControlSection({
  id,
  label,
  title,
  aside,
  children,
  className,
}: {
  id: string;
  label: string;
  title: string;
  aside?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <Section
      id={id}
      title={label}
      description={title}
      actions={aside}
      className={cn("scroll-mt-24", className)}
    >
      {children}
    </Section>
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
        "flex flex-col items-center gap-2 rounded-lg border border-dashed border-border-strong bg-surface-2/60 px-5 py-8 text-center",
        className,
      )}
    >
      <p className="title-card">{title}</p>
      <div className="max-w-md text-sm text-text-muted text-pretty">{children}</div>
      {action === undefined ? null : <div className="mt-2">{action}</div>}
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

export function SkeletonCard({ rows = 2, className }: { rows?: number; className?: string }) {
  return (
    <div aria-hidden="true" className={cn("card flex flex-col divide-y divide-border", className)}>
      {Array.from({ length: rows }, (_, row) => (
        <div key={row} className="flex flex-col gap-2.5 p-4">
          <span className="skeleton h-4 w-32" />
          <span className="skeleton h-3.5 w-2/3" />
          <span className="skeleton h-3.5 w-1/2" />
        </div>
      ))}
    </div>
  );
}

export const textLink = "link underline decoration-accent/40 hover:decoration-accent";
