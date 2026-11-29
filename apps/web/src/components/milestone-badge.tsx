import { CURRENT_MILESTONE, isShipped, type MilestoneId, MILESTONES } from "@/lib/roadmap";
import { cn } from "@/lib/utils";

function isNext(id: MilestoneId): boolean {
  const current = MILESTONES.findIndex((milestone) => milestone.id === CURRENT_MILESTONE);
  return MILESTONES[current + 1]?.id === id;
}

export function MilestoneBadge({
  id,
  live = false,
  className,
}: {
  id: MilestoneId;
  live?: boolean;
  className?: string;
}) {
  if (live || isShipped(id)) {
    return (
      <span className={cn("badge badge-success", className)}>
        <span aria-hidden="true" className="size-1.5 rounded-full bg-success" />
        Live
      </span>
    );
  }
  return (
    <span className={cn("badge", isNext(id) ? "badge-accent" : null, className)}>
      <span className="sr-only">Available in</span>
      <span aria-hidden="true">In</span>
      {id}
    </span>
  );
}
