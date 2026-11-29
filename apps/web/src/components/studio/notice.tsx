import { AlertTriangle, CircleSlash, Info } from "lucide-react";
import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

export type NoticeTone = "neutral" | "warning" | "danger";

export type BadgeTone = "neutral" | "accent" | "success" | "warning" | "danger";

const BADGE_TONES: Record<BadgeTone, string> = {
  neutral: "badge",
  accent: "badge badge-accent",
  success: "badge badge-success",
  warning: "badge badge-warning",
  danger: "badge badge-danger",
};

export function badgeClass(tone: BadgeTone = "neutral"): string {
  return BADGE_TONES[tone];
}

const TONES: Record<NoticeTone, string> = {
  neutral: "border-border bg-surface-2 text-text",
  warning: "border-warning/30 bg-warning-soft text-text",
  danger: "border-danger/30 bg-danger-soft text-text",
};

const ICONS: Record<NoticeTone, typeof Info> = {
  neutral: Info,
  warning: AlertTriangle,
  danger: CircleSlash,
};

const ICON_COLOR: Record<NoticeTone, string> = {
  neutral: "text-text-subtle",
  warning: "text-warning",
  danger: "text-danger",
};

export function StudioNotice({
  tone = "neutral",
  title,
  children,
  action,
  role,
  className,
  compact = false,
}: {
  tone?: NoticeTone;
  title: string;
  children?: ReactNode;
  action?: ReactNode;
  role?: "alert" | "status";
  className?: string;
  compact?: boolean;
}) {
  const Icon = ICONS[tone];
  return (
    <div
      role={role}
      className={cn(
        "flex gap-3 rounded-lg border",
        compact ? "px-3 py-2" : "p-3",
        TONES[tone],
        className,
      )}
    >
      <Icon className={cn("mt-0.5 size-4 shrink-0", ICON_COLOR[tone])} aria-hidden="true" />
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <p className="text-sm font-medium break-words">{title}</p>
        {children === undefined ? null : (
          <div className="text-sm break-words text-text-muted text-pretty">{children}</div>
        )}
        {action === undefined ? null : <div className="mt-2 flex flex-wrap gap-2">{action}</div>}
      </div>
    </div>
  );
}
