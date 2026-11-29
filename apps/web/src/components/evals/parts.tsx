import type { ReactNode } from "react";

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
    <div className="flex flex-col items-start gap-1 rounded-lg border border-dashed border-border-strong px-4 py-6">
      <h3 className="text-sm font-medium text-text">{title}</h3>
      <div className="max-w-2xl text-sm text-text-muted text-pretty">{children}</div>
    </div>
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
