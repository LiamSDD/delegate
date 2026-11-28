"use client";

import { useMemo } from "react";

import type { MissionPanelProps } from "../run/panels/types";
import { CodeRunPanel } from "./code-run-view";
import { foldCodeRun } from "./code-state";

export function StudioCodeRunPanel({ events }: MissionPanelProps) {
  const view = useMemo(() => foldCodeRun(events), [events]);
  return <CodeRunPanel view={view} usage={null} />;
}
