import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { AutopilotView } from "@/components/run/autopilot-view";
import { RunView } from "@/components/run/run-view";
import { isBuildFromSuggestionsEnabled, isShipAPrEnabled } from "@/flags";
import { apiDeps } from "@/server/deps";
import { reviveOrSweep } from "@/server/durable";
import { currentGuest } from "@/server/page-session";
import { nameRun } from "@/server/run-names";
import { getRunRecord } from "@/server/runs";

export const maxDuration = 300;

export const metadata: Metadata = { title: "Run" };

export default async function RunPage({ params }: PageProps<"/runs/[id]">) {
  const { id } = await params;
  const guest = await currentGuest();
  if (guest === null) notFound();
  const found = await getRunRecord(guest.app, guest.session.userId, id);
  if (found === null) notFound();
  const record = (await reviveOrSweep(guest.app, guest.session.userId, found, apiDeps())) ?? found;
  const name = await nameRun(guest.app, guest.session, record);
  if (record.mission === "autopilot")
    return (
      <AutopilotView
        key={record.id}
        runId={record.id}
        simulated={record.execution === "simulated"}
        buildFromSuggestions={isBuildFromSuggestionsEnabled(process.env)}
      />
    );
  return (
    <RunView
      key={record.id}
      runId={record.id}
      target={name.title}
      detail={name.detail}
      simulated={record.execution === "simulated"}
      missionId={record.mission}
      shipEnabled={isShipAPrEnabled(process.env)}
      buildFromSuggestions={isBuildFromSuggestionsEnabled(process.env)}
    />
  );
}
