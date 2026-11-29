import Link from "next/link";
import type { ReactNode } from "react";

import { RoadmapRail } from "@/components/roadmap-rail";
import { type MilestoneId, milestoneById } from "@/lib/roadmap";

export interface ArrivalPageProps {
  section: string;
  milestone: MilestoneId;
  title: string;
  summary: string;
  willShow: readonly string[];
  children?: ReactNode;
}

export function ArrivalPage({
  section,
  milestone,
  title,
  summary,
  willShow,
  children,
}: ArrivalPageProps) {
  const target = milestoneById(milestone);
  return (
    <div className="page page-y @container">
      <div className="grid grid-cols-1 gap-10 @4xl:grid-cols-[minmax(0,1fr)_18rem] @4xl:gap-14">
        <div className="flex max-w-2xl min-w-0 flex-col gap-8">
          <header className="flex flex-col gap-3">
            <p className="eyebrow">
              {section} <span aria-hidden="true">·</span> arrives in{" "}
              <span className="text-accent">{target.id}</span> <span aria-hidden="true">·</span>{" "}
              {target.title}
            </p>
            <h1 className="title-page">{title}</h1>
            <p className="lead">{summary}</p>
          </header>
          <section aria-labelledby="will-show" className="flex flex-col gap-3">
            <h2 id="will-show" className="title-section">
              What this page will show
            </h2>
            <ol className="card stagger divide-y divide-border">
              {willShow.map((item, index) => (
                <li key={item} className="flex items-start gap-3 px-4 py-3 text-sm">
                  <span
                    aria-hidden="true"
                    className="flex size-5 shrink-0 items-center justify-center rounded-sm bg-surface-2 text-2xs font-medium text-text-muted tabular"
                  >
                    {index + 1}
                  </span>
                  <span className="min-w-0 text-text">{item}</span>
                </li>
              ))}
            </ol>
          </section>
          {children}
          <p className="text-sm text-text-muted">
            Nothing on this page is simulated. Until {target.id} ships it stays empty rather than
            showing sample data.{" "}
            <Link href="/" className="link">
              Back to home
            </Link>
          </p>
        </div>
        <aside className="min-w-0">
          <RoadmapRail target={milestone} />
        </aside>
      </div>
    </div>
  );
}
