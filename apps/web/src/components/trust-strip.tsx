import Link from "next/link";
import type { ReactNode } from "react";

import { MilestoneBadge } from "@/components/milestone-badge";
import {
  EvalsDiagram,
  EventLogDiagram,
  PolicyDiagram,
  QuarantineDiagram,
} from "@/components/trust-diagrams";
import { type MilestoneId } from "@/lib/roadmap";
import { docsHref } from "@/lib/docs/manifest";

interface TrustClaim {
  title: string;
  claim: string;
  mechanism: string;
  doc: { source: string; anchor?: string };
  arrives: MilestoneId;
  diagram: ReactNode;
}

const CLAIMS: readonly TrustClaim[] = [
  {
    title: "Quarantined reader",
    claim:
      "Web pages, uploads and connector data are read only by a tool-less model call that returns schema-checked fields. Agents with tools never see the raw text.",
    mechanism: "packages/runtime",
    doc: { source: "docs/adr/0002-quarantined-reader.md" },
    arrives: "M1",
    diagram: <QuarantineDiagram />,
  },
  {
    title: "Policy on every tool call",
    claim:
      "Capabilities, egress allowlists, spend caps and data classes are checked in code before a call runs. Allows and denials are both audited.",
    mechanism: "packages/policy",
    doc: { source: "docs/SECURITY.md", anchor: "controls" },
    arrives: "M4",
    diagram: <PolicyDiagram />,
  },
  {
    title: "Append-only event log",
    claim:
      "Plans, tool calls, policy decisions and approvals are typed events. The run view, traces, replay and forks are all rebuilt from them.",
    mechanism: "run_events",
    doc: { source: "docs/ARCHITECTURE.md", anchor: "event-stream" },
    arrives: "M4",
    diagram: <EventLogDiagram />,
  },
  {
    title: "Evals with confidence intervals",
    claim:
      "At least three trials per golden case, reported as mean ± 95% CI. A change that lowers quality or lets one attack through is rejected locally.",
    mechanism: "packages/evals",
    doc: { source: "docs/guides/evals.md" },
    arrives: "M4",
    diagram: <EvalsDiagram />,
  },
];

function docLabel(path: string): string {
  const file = path.split("/").at(-1) ?? path;
  const adr = /^(\d{4})-/.exec(file);
  return path.includes("/adr/") && adr ? `ADR ${adr[1] ?? ""}` : file;
}

export function TrustStrip() {
  return (
    <div className="@container">
      <ol className="grid grid-cols-1 gap-4 @2xl:grid-cols-2">
        {CLAIMS.map((item) => {
          const href = docsHref(item.doc.source, item.doc.anchor);
          return (
            <li key={item.title} className="card flex min-w-0 flex-col overflow-hidden">
              <div className="flex min-h-28 items-center justify-center border-b border-border bg-surface-2/60 px-4 py-6">
                {item.diagram}
              </div>
              <div className="flex flex-1 flex-col gap-3 p-4 @md:p-5">
                <div className="flex min-w-0 items-start justify-between gap-3">
                  <h3 className="title-card min-w-0">{item.title}</h3>
                  <MilestoneBadge id={item.arrives} />
                </div>
                <p className="text-sm text-text-muted text-pretty">{item.claim}</p>
                <div className="mt-auto flex min-w-0 items-center justify-between gap-3 border-t border-border pt-3 text-xs">
                  <code className="min-w-0 truncate font-mono text-2xs text-text-subtle">
                    {item.mechanism}
                  </code>
                  <Link href={href} className="link shrink-0 whitespace-nowrap">
                    {docLabel(item.doc.source)}
                  </Link>
                </div>
              </div>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
