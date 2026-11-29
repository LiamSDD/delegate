import { CURRENT_MILESTONE, type MilestoneId, MILESTONES } from "@/lib/roadmap";
import { cn } from "@/lib/utils";

export function RoadmapRail({ target }: { target: MilestoneId }) {
  const currentIndex = MILESTONES.findIndex((milestone) => milestone.id === CURRENT_MILESTONE);
  return (
    <nav aria-label="Roadmap" className="flex flex-col gap-3">
      <p className="text-sm font-medium text-text">Roadmap</p>
      <ol className="relative flex flex-col before:absolute before:top-3 before:bottom-3 before:left-[3.5px] before:w-px before:bg-border">
        {MILESTONES.map((milestone, index) => {
          const isCurrent = milestone.id === CURRENT_MILESTONE;
          const isTarget = milestone.id === target;
          const isPast = index < currentIndex;
          return (
            <li
              key={milestone.id}
              aria-current={isCurrent ? "step" : undefined}
              className="relative flex min-h-8 items-center gap-3 text-sm"
            >
              <span
                aria-hidden="true"
                className={cn(
                  "size-2 shrink-0 rounded-full border",
                  isTarget
                    ? "border-accent bg-accent"
                    : isCurrent
                      ? "border-text bg-bg"
                      : isPast
                        ? "border-text bg-text"
                        : "border-border-strong bg-bg",
                )}
              />
              <span
                className={cn(
                  "w-6 shrink-0 text-xs font-medium tabular",
                  isTarget ? "text-accent" : "text-text-subtle",
                )}
              >
                {milestone.id}
              </span>
              <span
                className={cn(
                  "min-w-0 truncate",
                  isTarget || isCurrent ? "text-text" : "text-text-muted",
                )}
              >
                {milestone.title}
              </span>
              {isCurrent || isTarget ? (
                <span className="ml-auto flex shrink-0 gap-1">
                  {isCurrent ? <span className="badge">In progress</span> : null}
                  {isTarget ? <span className="badge badge-accent">This page</span> : null}
                </span>
              ) : null}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
