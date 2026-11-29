"use client";

import { useEffect, useState, type ReactNode } from "react";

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

export const panelTitle = "text-sm font-medium text-text";

export const panelMeta = "text-xs text-text-subtle tabular";

export const emptyCard = "card flex flex-col gap-3 p-4 text-sm text-text-muted";

export const errorCard =
  "flex flex-col gap-2 rounded-lg border border-danger/30 bg-danger-soft p-4 text-sm";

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
