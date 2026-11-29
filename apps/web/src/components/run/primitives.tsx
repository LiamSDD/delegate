"use client";

import { useEffect, useState, type ReactNode } from "react";

import { EmptyState } from "@/components/ui/page";
import { cn } from "@/lib/utils";

export function Eyebrow({ children, className }: { children: ReactNode; className?: string }) {
  return <span className={cn("eyebrow", className)}>{children}</span>;
}

export type Tone = "neutral" | "accent" | "success" | "warning" | "danger";

const TONES: Record<Tone, string> = {
  neutral: "",
  accent: "badge-accent",
  success: "badge-success",
  warning: "badge-warning",
  danger: "badge-danger",
};

export const toneText: Record<Tone, string> = {
  neutral: "text-text",
  accent: "text-accent",
  success: "text-success",
  warning: "text-warning",
  danger: "text-danger",
};

export function Chip({
  tone = "neutral",
  children,
  className,
}: {
  tone?: Tone;
  children: ReactNode;
  className?: string;
}) {
  return <span className={cn("badge max-w-full", TONES[tone], className)}>{children}</span>;
}

export function useNow(active: boolean, intervalMs = 1000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => {
      setNow(Date.now());
    }, intervalMs);
    return () => {
      clearInterval(timer);
    };
  }, [active, intervalMs]);
  return now;
}

export const actionButton = "btn btn-secondary btn-sm";

export const primaryButton = "btn btn-primary btn-sm";

export const panelTitle = "title-section";

export const cardTitle = "title-card";

export const panelMeta = "text-xs text-text-subtle tabular";

export const emptyCard = "card flex flex-col gap-4 p-4 text-sm text-text-muted";

export const errorCard =
  "flex flex-col gap-2 rounded-lg border border-danger/30 bg-danger-soft p-4 text-sm";

export const alertBox =
  "rounded-lg border border-danger/30 bg-danger-soft px-3 py-2 text-sm text-danger";

export function LiveDot({ className }: { className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "size-1.5 shrink-0 rounded-full bg-current motion-safe:animate-pulse",
        className,
      )}
    />
  );
}

export function StatusDot({
  tone,
  live = false,
  className,
}: {
  tone: Tone;
  live?: boolean;
  className?: string;
}) {
  return (
    <span
      aria-hidden="true"
      className={cn("relative flex size-2 shrink-0", toneText[tone], className)}
    >
      {live ? (
        <span className="absolute inline-flex size-full rounded-full bg-current opacity-50 motion-safe:animate-ping" />
      ) : null}
      <span
        className={cn(
          "relative inline-flex size-2 rounded-full",
          tone === "neutral" ? "border border-border-strong" : "bg-current",
        )}
      />
    </span>
  );
}

export function PanelHeading({
  id,
  title,
  meta,
  actions,
  as: Heading = "h2",
}: {
  id?: string;
  title: ReactNode;
  meta?: ReactNode;
  actions?: ReactNode;
  as?: "h2" | "h3";
}) {
  return (
    <div className="flex min-h-8 flex-wrap items-center justify-between gap-x-3 gap-y-2">
      <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-1">
        <Heading id={id} className={Heading === "h2" ? panelTitle : cardTitle}>
          {title}
        </Heading>
        {meta === undefined || meta === null ? null : <span className={panelMeta}>{meta}</span>}
      </div>
      {actions === undefined || actions === null ? null : (
        <div className="flex flex-wrap items-center gap-2">{actions}</div>
      )}
    </div>
  );
}

export function PanelPlaceholder({
  waiting,
  waitingText,
  emptyText,
  children,
}: {
  waiting: boolean;
  waitingText: ReactNode;
  emptyText: ReactNode;
  children?: ReactNode;
}) {
  if (!waiting) return <EmptyState title={emptyText} className="px-4 py-8" />;
  return (
    <div className={emptyCard}>
      <p className="flex items-start gap-2">
        <LiveDot className="mt-1.5 text-accent" />
        <span>{waitingText}</span>
      </p>
      {children === undefined ? null : (
        <div aria-hidden="true" className="flex flex-col gap-2">
          {children}
        </div>
      )}
    </div>
  );
}
