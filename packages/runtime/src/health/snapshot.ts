import { type ChainEntry } from "../models";
import { probeKey } from "./chain";
import { ProbeFailureSchema, type ProbeFailure, type ProbeResult } from "./probe";

export const HEALTH_DEMOTE_WINDOW_MS = 15 * 60_000;

const DEMOTING_FAILURES: ReadonlySet<ProbeFailure> = new Set<ProbeFailure>([
  "unavailable",
  "client_error",
  "empty",
  "invalid_tool_call",
]);

export type HealthStatus = Pick<ProbeResult, "ok" | "failure" | "probedAt">;

export interface HealthSnapshot {
  readonly takenAt: number;
  readonly latest: ReadonlyMap<string, HealthStatus>;
}

export interface HealthRow {
  provider: string;
  model: string;
  kind: "text" | "tool" | "catalogue";
  ok: boolean;
  failure: string | null;
  probedAt: string;
}

function statusOf(row: HealthRow): HealthStatus {
  const failure = ProbeFailureSchema.safeParse(row.failure);
  return { ok: row.ok, failure: failure.success ? failure.data : null, probedAt: row.probedAt };
}

function newer(a: HealthRow | undefined, b: HealthRow): boolean {
  return a === undefined || Date.parse(b.probedAt) > Date.parse(a.probedAt);
}

export function snapshotFromRows(rows: readonly HealthRow[], now: number): HealthSnapshot {
  const byKind = new Map<string, Partial<Record<"text" | "tool", HealthRow>>>();
  for (const row of rows) {
    if (row.kind === "catalogue") continue;
    const key = probeKey(row.provider, row.model);
    const kinds = byKind.get(key) ?? {};
    if (newer(kinds[row.kind], row)) kinds[row.kind] = row;
    byKind.set(key, kinds);
  }
  const latest = new Map<string, HealthStatus>();
  for (const [key, kinds] of byKind) {
    const candidates = [kinds.text, kinds.tool].filter(
      (row): row is HealthRow => row !== undefined,
    );
    const failing = candidates.filter((row) => !row.ok);
    const pool = failing.length > 0 ? failing : candidates;
    let chosen: HealthRow | undefined;
    for (const row of pool) if (newer(chosen, row)) chosen = row;
    if (chosen !== undefined) latest.set(key, statusOf(chosen));
  }
  return { takenAt: now, latest };
}

function isDemoted(entry: ChainEntry, snapshot: HealthSnapshot, now: number): boolean {
  if (entry.credentialId !== undefined) return false;
  const status = snapshot.latest.get(probeKey(entry.provider.id, entry.model));
  if (status === undefined || status.ok || status.failure === null) return false;
  if (now - Date.parse(status.probedAt) > HEALTH_DEMOTE_WINDOW_MS) return false;
  return DEMOTING_FAILURES.has(status.failure);
}

export function orderByHealth(
  chain: readonly ChainEntry[],
  snapshot: HealthSnapshot | undefined,
  now: number,
): { chain: ChainEntry[]; demoted: string[] } {
  if (snapshot === undefined) return { chain: [...chain], demoted: [] };
  const kept: ChainEntry[] = [];
  const demoted: ChainEntry[] = [];
  for (const entry of chain) (isDemoted(entry, snapshot, now) ? demoted : kept).push(entry);
  return {
    chain: [...kept, ...demoted],
    demoted: demoted.map((entry) => probeKey(entry.provider.id, entry.model)),
  };
}
