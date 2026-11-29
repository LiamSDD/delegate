import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

export const checkboxClass =
  "size-4 shrink-0 cursor-pointer rounded-xs accent-accent disabled:cursor-not-allowed disabled:opacity-60";

export const callout = {
  danger: "rounded-lg border border-danger/30 bg-danger-soft px-3 py-2 text-sm text-danger",
  warning: "rounded-lg border border-warning/30 bg-warning-soft px-3 py-2 text-sm text-warning",
  success: "rounded-lg border border-success/30 bg-success-soft px-3 py-2 text-sm text-success",
  neutral: "rounded-lg border border-border bg-surface-2 px-3 py-2 text-sm text-text-muted",
} as const;

export const settingsList = "flex min-w-0 flex-col divide-y divide-border border-t border-border";
export const settingsRow = "flex min-w-0 flex-col gap-3 px-4 py-3.5 @lg:px-5";
export const fieldGrid = "grid min-w-0 grid-cols-1 gap-4 @md:grid-cols-2";
export const fieldStack = "flex min-w-0 flex-col gap-1.5";
export const innerList =
  "flex min-w-0 flex-col divide-y divide-border rounded-lg border border-border";
export const monoChip =
  "rounded-xs bg-surface-2 px-1.5 py-0.5 font-mono text-2xs break-all text-text-muted";

type Tone = "default" | "danger";

export function SettingsSection({
  id,
  title,
  lede,
  eyebrow,
  actions,
  tone = "default",
  children,
}: {
  id?: string;
  title: string;
  lede?: ReactNode;
  eyebrow?: string;
  actions?: ReactNode;
  tone?: Tone;
  children?: ReactNode;
}) {
  const danger = tone === "danger";
  return (
    <section
      aria-labelledby={id}
      className={cn(
        "@container card flex min-w-0 scroll-mt-24 flex-col",
        danger ? "border-danger/30" : null,
      )}
    >
      <div className="flex min-w-0 flex-col gap-3 px-4 pt-4 pb-4 @lg:flex-row @lg:items-start @lg:justify-between @lg:gap-6 @lg:px-5 @lg:pt-5">
        <div className="flex max-w-2xl min-w-0 flex-col gap-1">
          {eyebrow === undefined ? null : (
            <p className={cn("eyebrow", danger ? "text-danger" : null)}>{eyebrow}</p>
          )}
          <h2 id={id} className="title-card break-words">
            {title}
          </h2>
          {lede === undefined ? null : <p className="field-hint text-pretty">{lede}</p>}
        </div>
        {actions === undefined ? null : (
          <div className="flex min-w-0 shrink-0 flex-wrap items-center gap-2">{actions}</div>
        )}
      </div>
      {children}
    </section>
  );
}

export function SettingsBody({
  divided = false,
  className,
  children,
}: {
  divided?: boolean;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div
      className={cn(
        "flex min-w-0 flex-col gap-4 px-4 pb-4 @lg:px-5 @lg:pb-5",
        divided ? "border-t border-border pt-4 @lg:pt-5" : null,
        className,
      )}
    >
      {children}
    </div>
  );
}

export function SettingsFooter({
  hint,
  tone = "default",
  children,
}: {
  hint?: ReactNode;
  tone?: Tone;
  children: ReactNode;
}) {
  return (
    <div
      className={cn(
        "flex min-w-0 flex-wrap items-center justify-end gap-x-4 gap-y-2 rounded-b-lg border-t px-4 py-3 @lg:px-5",
        tone === "danger" ? "border-danger/20 bg-danger-soft/40" : "border-border bg-surface-2/50",
      )}
    >
      {hint === undefined || hint === null || hint === false ? null : (
        <div className="field-hint mr-auto min-w-0 basis-full break-words @md:basis-0 @md:flex-1">
          {hint}
        </div>
      )}
      <div className="flex flex-wrap items-center justify-end gap-2">{children}</div>
    </div>
  );
}

export function SettingsEmpty({
  title,
  action,
  children,
}: {
  title?: string;
  action?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div
      data-empty-state=""
      className="flex min-w-0 flex-col items-center gap-1 rounded-lg border border-dashed border-border-strong bg-surface-2/50 px-4 py-6 text-center"
    >
      {title === undefined ? null : <p className="title-card">{title}</p>}
      {children === undefined ? null : (
        <div className="max-w-md text-sm break-words text-text-muted text-pretty">{children}</div>
      )}
      {action === undefined ? null : <div className="mt-2">{action}</div>}
    </div>
  );
}
