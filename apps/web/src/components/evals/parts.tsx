import type { ReactNode } from "react";

import { EmptyState } from "@/components/ui/page";

export const evalDateFormat = new Intl.DateTimeFormat("en-GB", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "UTC",
});

export function pct(value: number): string {
  return `${(value * 100).toFixed(0)}%`;
}

export const rowHeaderTable = "table-ui";

export function Code({ children }: { children: ReactNode }) {
  return (
    <code className="rounded-xs bg-surface-2 px-1 py-0.5 font-mono text-xs break-words text-text">
      {children}
    </code>
  );
}

export function Empty({ title, children }: { title: string; children: ReactNode }) {
  return (
    <EmptyState
      title={title}
      description={<div className="flex flex-col gap-2 text-pretty">{children}</div>}
    />
  );
}

export function Badge({
  tone,
  children,
}: {
  tone: "success" | "warning" | "neutral";
  children: ReactNode;
}) {
  const tones = {
    success: "badge badge-success",
    warning: "badge badge-warning",
    neutral: "badge",
  } as const;
  return <span className={tones[tone]}>{children}</span>;
}
