import { MODEL_ROLES, type ModelRole } from "../events";
import { type ModelsConfig } from "../models";
import { redactSecrets } from "../redact";
import { probeKey } from "./chain";
import { driftMessage, rolesUsing, type DriftWarning } from "./drift";
import { ProbeFailureSchema, type ProbeFailure } from "./probe";

export const STATUS_STALE_AFTER_MS = 2 * 60 * 60_000;
export const STATUS_WINDOW_MS = 24 * 60 * 60_000;
const STATUS_CLOCK_SKEW_MS = 5 * 60_000;

export interface StatusRow {
  provider: string;
  model: string;
  kind: "text" | "tool" | "catalogue";
  ok: boolean;
  failure: string | null;
  detail: string | null;
  probedAt: string;
}

export interface RoleFailure {
  model: string;
  failure: ProbeFailure;
  detail: string | null;
  at: string;
}

export interface RoleStatus {
  role: ModelRole;
  entries: number;
  probes: number;
  okProbes: number;
  availability: number | null;
  lastOkAt: string | null;
  lastFailure: RoleFailure | null;
  stale: boolean;
  checkedAgo: string;
}

export interface HealthSummary {
  roles: RoleStatus[];
  drift: DriftWarning[];
  lastCheckedAt: string | null;
  checkedAgo: string;
  stale: boolean;
  totalOutage: boolean;
}

export type StatusLoad = { state: "ready"; summary: HealthSummary } | { state: "unavailable" };

interface TimedRow {
  row: StatusRow;
  at: number;
}

export function formatAgo(ms: number): string {
  const minutes = Math.floor(Math.max(0, ms) / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${String(minutes)} min ago`;
  return `${String(Math.floor(minutes / 60))} h ago`;
}

function newest(rows: readonly TimedRow[]): TimedRow | undefined {
  let found: TimedRow | undefined;
  for (const row of rows) if (found === undefined || row.at > found.at) found = row;
  return found;
}

function inWindow(rows: readonly StatusRow[], now: number): TimedRow[] {
  return rows
    .map((row) => ({ row, at: Date.parse(row.probedAt) }))
    .filter(
      ({ at }) =>
        Number.isFinite(at) && at >= now - STATUS_WINDOW_MS && at <= now + STATUS_CLOCK_SKEW_MS,
    );
}

function roleKeys(config: ModelsConfig, role: ModelRole, interactiveOnly: boolean): Set<string> {
  return new Set(
    config.roles[role]
      .filter((entry) => !interactiveOnly || entry.interactive !== false)
      .map((entry) => probeKey(entry.provider, entry.model)),
  );
}

function configuredKeys(config: ModelsConfig, interactiveOnly: boolean): Set<string> {
  return new Set(MODEL_ROLES.flatMap((role) => [...roleKeys(config, role, interactiveOnly)]));
}

function lastFailureOf(rows: readonly TimedRow[]): RoleFailure | null {
  const failing = rows.filter(
    ({ row }) => !row.ok && ProbeFailureSchema.safeParse(row.failure).success,
  );
  const found = newest(failing);
  if (found === undefined) return null;
  return {
    model: found.row.model,
    failure: ProbeFailureSchema.parse(found.row.failure),
    detail: found.row.detail === null ? null : redactSecrets(found.row.detail).slice(0, 200),
    at: found.row.probedAt,
  };
}

function roleStatus(role: ModelRole, rows: readonly TimedRow[], now: number): RoleStatus {
  const okRows = rows.filter(({ row }) => row.ok);
  const checked = newest(rows);
  return {
    role,
    entries: new Set(rows.map(({ row }) => probeKey(row.provider, row.model))).size,
    probes: rows.length,
    okProbes: okRows.length,
    availability: rows.length === 0 ? null : okRows.length / rows.length,
    lastOkAt: newest(okRows)?.row.probedAt ?? null,
    lastFailure: lastFailureOf(rows),
    stale: checked === undefined || now - checked.at > STATUS_STALE_AFTER_MS,
    checkedAgo: checked === undefined ? "never" : formatAgo(now - checked.at),
  };
}

function latestPerKind(rows: readonly TimedRow[]): Map<string, TimedRow[]> {
  const byKey = new Map<string, Map<StatusRow["kind"], TimedRow>>();
  for (const timed of rows) {
    const key = probeKey(timed.row.provider, timed.row.model);
    const kinds = byKey.get(key) ?? new Map<StatusRow["kind"], TimedRow>();
    const current = kinds.get(timed.row.kind);
    if (current === undefined || timed.at > current.at) kinds.set(timed.row.kind, timed);
    byKey.set(key, kinds);
  }
  return new Map([...byKey].map(([key, kinds]) => [key, [...kinds.values()]]));
}

function driftOf(config: ModelsConfig, catalogue: readonly TimedRow[]): DriftWarning[] {
  const latest = latestPerKind(catalogue);
  const warnings: DriftWarning[] = [];
  const seen = new Set<string>();
  for (const role of MODEL_ROLES)
    for (const entry of config.roles[role]) {
      const key = probeKey(entry.provider, entry.model);
      if (seen.has(key)) continue;
      seen.add(key);
      const row = latest.get(key)?.[0];
      if (row === undefined || row.row.ok) continue;
      const roles = rolesUsing(config, entry.provider, entry.model);
      warnings.push({
        provider: entry.provider,
        model: entry.model,
        roles,
        message: driftMessage(entry.provider, entry.model, roles),
      });
    }
  return warnings;
}

export function summariseHealth(
  rows: readonly StatusRow[],
  config: ModelsConfig,
  now: number,
): HealthSummary {
  const interactive = configuredKeys(config, true);
  const configured = configuredKeys(config, false);
  const timed = inWindow(rows, now);
  const probes = timed.filter(
    ({ row }) => row.kind !== "catalogue" && interactive.has(probeKey(row.provider, row.model)),
  );
  const catalogue = timed.filter(
    ({ row }) => row.kind === "catalogue" && configured.has(probeKey(row.provider, row.model)),
  );
  const roles = MODEL_ROLES.map((role) => {
    const keys = roleKeys(config, role, true);
    return roleStatus(
      role,
      probes.filter(({ row }) => keys.has(probeKey(row.provider, row.model))),
      now,
    );
  });
  const latest = [...latestPerKind(probes).values()];
  const checked = newest(probes);
  return {
    roles,
    drift: driftOf(config, catalogue),
    lastCheckedAt: checked?.row.probedAt ?? null,
    checkedAgo: checked === undefined ? "never" : formatAgo(now - checked.at),
    stale: checked === undefined || now - checked.at > STATUS_STALE_AFTER_MS,
    totalOutage: latest.length > 0 && latest.every((kinds) => kinds.every(({ row }) => !row.ok)),
  };
}
