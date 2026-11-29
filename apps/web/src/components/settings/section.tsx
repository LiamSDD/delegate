import type { ReactNode } from "react";

export const checkboxClass =
  "size-4 shrink-0 cursor-pointer rounded-xs accent-accent disabled:cursor-not-allowed disabled:opacity-60";

export const callout = {
  danger: "rounded-lg border border-danger/30 bg-danger-soft px-3 py-2 text-sm text-danger",
  warning: "rounded-lg border border-warning/30 bg-warning-soft px-3 py-2 text-sm text-warning",
  success: "rounded-lg border border-success/30 bg-success-soft px-3 py-2 text-sm text-success",
  neutral: "rounded-lg border border-border bg-surface-2 px-3 py-2 text-sm text-text-muted",
} as const;

export function SettingsSection({
  id,
  title,
  lede,
  children,
}: {
  id?: string;
  title: string;
  lede?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section
      aria-labelledby={id}
      className="flex min-w-0 scroll-mt-24 flex-col gap-4 border-t border-border pt-6"
    >
      <div className="flex max-w-2xl min-w-0 flex-col gap-1">
        <h2 id={id} className="text-sm font-medium text-text">
          {title}
        </h2>
        {lede === undefined ? null : <p className="field-hint text-pretty">{lede}</p>}
      </div>
      {children}
    </section>
  );
}
