import type { RunState } from "@delegate/runtime";
import { STUDIO_COPY, studioPath } from "@delegate/studio";

export interface StudioRunSummary {
  units: { settled: number; model: number; default: number; user: number };
  version: {
    number: number;
    mode: string;
    badge: string | null;
    href: string;
    status: string;
  } | null;
  checks: { passed: number; failed: number; gate: "pass" | "fail" } | null;
  ship: {
    target: "share" | "pull_request";
    status: "pending" | "approved" | "rejected";
    shipped: boolean;
  } | null;
}

function modeBadge(mode: string, status: string): string | null {
  if (status === "scaffold") return STUDIO_COPY.scaffold.badge;
  if (mode === "fallback") return STUDIO_COPY.fallback.badge;
  if (mode === "mixed") return STUDIO_COPY.mixed.badge;
  return status === "partial" ? STUDIO_COPY.partial.badge : null;
}

export function studioRunSummary(state: RunState | null): StudioRunSummary | null {
  const studio = state?.studio;
  if (studio === undefined) return null;
  const { units, version, checks, ship } = studio;
  return {
    units: {
      settled: units.settled,
      model: units.model,
      default: units.default,
      user: units.user,
    },
    version:
      version === undefined
        ? null
        : {
            number: version.number,
            mode: version.mode,
            status: version.status,
            badge: modeBadge(version.mode, version.status),
            href: studioPath(version.projectId, version.versionId),
          },
    checks:
      checks === undefined
        ? null
        : { passed: checks.summary.passed, failed: checks.summary.failed, gate: checks.gate },
    ship:
      ship === undefined
        ? null
        : { target: ship.target, status: ship.status, shipped: ship.shipped !== undefined },
  };
}
