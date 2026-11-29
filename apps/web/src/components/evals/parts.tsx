import { ChevronDown } from "lucide-react";
import type { ReactNode } from "react";

import type { MeanInterval, ProportionInterval } from "@delegate/evals/results";

import { EmptyState, Section } from "@/components/ui/page";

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

export function Empty({
  title,
  children,
  commands,
}: {
  title: string;
  children: ReactNode;
  commands?: readonly string[];
}) {
  return (
    <EmptyState
      title={title}
      description={<p className="text-pretty">{children}</p>}
      action={
        commands === undefined || commands.length === 0 ? undefined : (
          <pre className="code-block max-w-full text-left break-words whitespace-pre-wrap">
            <code>{commands.join("\n")}</code>
          </pre>
        )
      }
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

export function ModeBadge({ mode }: { mode: "live" | "replay" }) {
  return mode === "replay" ? (
    <Badge tone="warning">Replay</Badge>
  ) : (
    <Badge tone="success">Live</Badge>
  );
}

export function Proportion({ value }: { value: ProportionInterval | null }) {
  if (value === null) return <span className="text-text-subtle">no data</span>;
  return (
    <span className="tabular">
      <span className="text-text">{pct(value.rate)}</span>{" "}
      <span className="text-xs text-text-subtle">
        [{pct(value.lower)}, {pct(value.upper)}] n={value.n}
      </span>
    </span>
  );
}

export function MeanValue({ value }: { value: MeanInterval | null }) {
  if (value === null) return <span className="text-text-subtle">no data</span>;
  return (
    <>
      <span className="text-text">{value.mean.toFixed(2)}</span>{" "}
      <span className="text-xs text-text-subtle">
        {value.lower === null || value.upper === null
          ? `n=${value.n}, no CI`
          : `± ${((value.upper - value.lower) / 2).toFixed(2)} n=${value.n}`}
      </span>
    </>
  );
}

export function ViewSection({
  id,
  title,
  intro,
  method,
  children,
}: {
  id: string;
  title: string;
  intro: ReactNode;
  method?: { label: string; text: ReactNode };
  children: ReactNode;
}) {
  return (
    <Section
      id={id}
      title={title}
      className="scroll-mt-[calc(var(--shell-top)+1rem)]"
      description={
        <div className="flex flex-col items-start gap-1.5">
          <p className="text-pretty">{intro}</p>
          {method === undefined ? null : (
            <details className="group/method w-full">
              <summary className="inline-flex cursor-pointer list-none items-center gap-1 rounded-xs text-xs font-medium text-text-subtle transition-colors hover:text-text [&::-webkit-details-marker]:hidden">
                {method.label}
                <ChevronDown
                  aria-hidden="true"
                  className="size-3.5 transition-transform group-open/method:rotate-180"
                />
              </summary>
              <p className="mt-2 border-l-2 border-border pl-3 text-pretty motion-safe:animate-fade-in">
                {method.text}
              </p>
            </details>
          )}
        </div>
      }
    >
      {children}
    </Section>
  );
}
