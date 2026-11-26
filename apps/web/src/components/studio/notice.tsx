import { AlertTriangle, CircleSlash, Info } from "lucide-react";
import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

export type NoticeTone = "neutral" | "warning" | "danger";

const TONES: Record<NoticeTone, string> = {
  neutral: "border-border bg-surface-2/60 text-text",
  warning: "border-warning/30 bg-warning-soft text-text",
  danger: "border-danger/30 bg-danger-soft text-text",
};

const ICONS: Record<NoticeTone, typeof Info> = {
  neutral: Info,
  warning: AlertTriangle,
  danger: CircleSlash,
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
        compact ? "px-3 py-2" : "px-3.5 py-3",
        TONES[tone],
        className,
      )}
    >
      <Icon
        className={cn(
          "mt-0.5 size-4 shrink-0",
          tone === "danger"
            ? "text-danger"
            : tone === "warning"
              ? "text-warning"
              : "text-text-subtle",
        )}
        aria-hidden="true"
      />
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <p className="text-sm font-medium">{title}</p>
        {children === undefined ? null : (
          <div className="text-sm text-text-muted text-pretty">{children}</div>
        )}
        {action === undefined ? null : <div className="mt-1 flex flex-wrap gap-2">{action}</div>}
      </div>
    </div>
  );
}
