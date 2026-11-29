import { MilestoneBadge } from "@/components/milestone-badge";
import {
  isMissionLive,
  type Mission,
  MISSION_GROUPS,
  missionById,
  missionsInGroup,
} from "@/lib/missions";

const ROW_GRID =
  "md:grid md:grid-cols-[minmax(0,11rem)_minmax(0,1fr)_minmax(0,12rem)_5rem_4.5rem] md:gap-4";

function CellLabel({ children }: { children: string }) {
  return <span className="mr-1.5 text-text-subtle md:sr-only">{children}</span>;
}

function MissionRow({ mission }: { mission: Mission }) {
  return (
    <li
      className={`flex flex-col gap-1 border-b border-border px-4 py-3 transition-colors last:border-b-0 hover:bg-surface-2/60 ${ROW_GRID} md:items-baseline`}
    >
      <div className="flex items-center justify-between gap-3 md:block">
        <h4 className="text-sm font-medium text-text">{mission.name}</h4>
        <MilestoneBadge id={mission.arrives} live={isMissionLive(mission)} className="md:hidden" />
      </div>
      <p className="text-sm text-text-muted">{mission.outcome}</p>
      <p className="text-sm text-text-muted">
        <CellLabel>Inputs</CellLabel>
        {mission.inputs}
      </p>
      <p className="text-sm text-text tabular">
        <CellLabel>Target</CellLabel>
        {mission.durationTarget ?? (
          <>
            <span aria-hidden="true" className="text-text-subtle">
              —
            </span>
            <span className="sr-only">No duration target yet</span>
          </>
        )}
      </p>
      <div className="hidden md:block md:justify-self-end">
        <MilestoneBadge id={mission.arrives} live={isMissionLive(mission)} />
      </div>
    </li>
  );
}

export function MissionCatalogue() {
  const customGoal = missionById("custom-goal");
  return (
    <div className="card overflow-hidden">
      <div
        aria-hidden="true"
        className={`hidden h-9 items-center border-b border-border px-4 text-xs font-medium text-text-subtle ${ROW_GRID}`}
      >
        <span>Mission</span>
        <span>Outcome</span>
        <span>Inputs</span>
        <span>Target</span>
        <span className="justify-self-end">Status</span>
      </div>
      {MISSION_GROUPS.map((group) => (
        <section
          key={group.id}
          aria-labelledby={`group-${group.id}`}
          className="border-b border-border"
        >
          <h3
            id={`group-${group.id}`}
            className="flex flex-wrap items-baseline gap-x-2 border-b border-border bg-surface-2 px-4 py-2 text-xs"
          >
            <span className="font-medium text-text">{group.name}</span>
            <span className="text-text-subtle">{group.setup}</span>
          </h3>
          <ul>
            {missionsInGroup(group.id).map((mission) => (
              <MissionRow key={mission.id} mission={mission} />
            ))}
          </ul>
        </section>
      ))}
      <p className="flex flex-col gap-1 px-4 py-3 text-sm text-text-muted sm:flex-row sm:items-center sm:gap-4">
        <span className="shrink-0 font-medium text-text">{customGoal.name}</span>
        <span className="min-w-0 flex-1">{customGoal.outcome}</span>
        <MilestoneBadge id={customGoal.arrives} className="self-start sm:self-auto" />
      </p>
    </div>
  );
}
