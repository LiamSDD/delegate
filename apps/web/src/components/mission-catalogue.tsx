import { Timer } from "lucide-react";

import { MilestoneBadge } from "@/components/milestone-badge";
import {
  isMissionLive,
  type Mission,
  MISSION_GROUPS,
  missionById,
  missionsInGroup,
} from "@/lib/missions";

function MissionCard({ mission }: { mission: Mission }) {
  return (
    <li className="card flex min-w-0 flex-col gap-3 p-4">
      <div className="flex min-w-0 items-start justify-between gap-3">
        <h4 className="title-card min-w-0 break-words">{mission.name}</h4>
        <MilestoneBadge id={mission.arrives} live={isMissionLive(mission)} />
      </div>
      <p className="text-sm text-text-muted text-pretty">{mission.outcome}</p>
      <p className="mt-auto flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 border-t border-border pt-3 text-xs text-text-subtle">
        <span className="min-w-0 break-words">
          <span className="sr-only">Inputs: </span>
          {mission.inputs}
        </span>
        {mission.durationTarget === null ? null : (
          <>
            <span aria-hidden="true">·</span>
            <span className="inline-flex shrink-0 items-center gap-1 text-text-muted tabular">
              <Timer className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
              <span className="sr-only">Target: </span>
              {mission.durationTarget}
            </span>
          </>
        )}
      </p>
    </li>
  );
}

export function MissionCatalogue() {
  const customGoal = missionById("custom-goal");
  return (
    <div className="flex min-w-0 flex-col gap-8">
      {MISSION_GROUPS.map((group) => (
        <section
          key={group.id}
          aria-labelledby={`group-${group.id}`}
          className="flex min-w-0 flex-col gap-3"
        >
          <h3
            id={`group-${group.id}`}
            className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-sm"
          >
            <span className="font-medium text-text">{group.name}</span>
            <span aria-hidden="true" className="text-text-subtle">
              ·
            </span>
            <span className="text-xs text-text-subtle">{group.setup}</span>
          </h3>
          <ul className="auto-grid [--auto-grid-min:15rem]">
            {missionsInGroup(group.id).map((mission) => (
              <MissionCard key={mission.id} mission={mission} />
            ))}
          </ul>
        </section>
      ))}
      <div className="card-muted min-w-0 @container">
        <div className="flex min-w-0 flex-col gap-2 p-4 @xl:flex-row @xl:items-center @xl:gap-4">
          <div className="flex min-w-0 items-center justify-between gap-3 @xl:contents">
            <p className="title-card shrink-0">{customGoal.name}</p>
            <MilestoneBadge id={customGoal.arrives} className="@xl:order-last" />
          </div>
          <p className="min-w-0 flex-1 text-sm text-text-muted text-pretty">{customGoal.outcome}</p>
        </div>
      </div>
    </div>
  );
}
