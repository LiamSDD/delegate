import {
  ARCHETYPE_KIND,
  STUDIO_COPY,
  type Archetype,
  type CheckSummary,
  type GenerationMode,
  type Version,
  type VersionStatus,
} from "@delegate/studio";

export const ARCHETYPE_LABELS: Record<Archetype, string> = {
  landing: "Landing page",
  business: "Business site",
  portfolio: "Portfolio",
  docs: "Docs",
  dashboard: "Dashboard",
  tracker: "Tracker",
  directory: "Directory",
  intake: "Intake form",
};

export function archetypeLabel(archetype: Archetype): string {
  return ARCHETYPE_LABELS[archetype];
}

export function archetypeKind(archetype: Archetype): string {
  return ARCHETYPE_KIND[archetype];
}

export type BadgeTone = "neutral" | "accent" | "success" | "warning" | "danger";

export interface VersionBadge {
  key: "scaffold" | "fallback" | "mixed" | "partial" | "sample" | "model" | "user" | "restored";
  label: string;
  tone: BadgeTone;
  body: string | null;
}

const GENERATION: Record<GenerationMode, VersionBadge> = {
  model: { key: "model", label: "Written by a model", tone: "accent", body: null },
  user: { key: "user", label: "Your edits", tone: "neutral", body: null },
  mixed: {
    key: "mixed",
    label: STUDIO_COPY.mixed.badge,
    tone: "warning",
    body: STUDIO_COPY.mixed.body,
  },
  fallback: {
    key: "fallback",
    label: STUDIO_COPY.fallback.badge,
    tone: "warning",
    body: STUDIO_COPY.fallback.body,
  },
};

export function generationBadge(mode: GenerationMode, status: VersionStatus): VersionBadge {
  if (status === "scaffold")
    return {
      key: "scaffold",
      label: STUDIO_COPY.scaffold.badge,
      tone: "neutral",
      body: STUDIO_COPY.scaffold.body,
    };
  return GENERATION[mode];
}

export type VersionOrigin =
  | { kind: "restore"; from: Pick<Version, "number" | "mode" | "status"> | null }
  | { kind: "edit" }
  | { kind: "build" };

function originBadges(
  version: Pick<Version, "mode" | "status">,
  origin: VersionOrigin,
): VersionBadge[] {
  if (origin.kind === "restore") {
    const restored: VersionBadge = {
      key: "restored",
      label: origin.from === null ? "Restored" : `Restored from v${String(origin.from.number)}`,
      tone: "neutral",
      body: null,
    };
    return origin.from === null
      ? [restored]
      : [restored, { ...generationBadge(origin.from.mode, origin.from.status), body: null }];
  }
  if (origin.kind === "edit" && version.status !== "scaffold")
    return [{ key: "user", label: "Your edits", tone: "neutral", body: null }];
  return [generationBadge(version.mode, version.status)];
}

export function versionBadges(
  version: Pick<Version, "mode" | "status" | "blocks">,
  origin: VersionOrigin = { kind: "build" },
): VersionBadge[] {
  const badges = originBadges(version, origin);
  if (version.status === "partial")
    badges.push({
      key: "partial",
      label: STUDIO_COPY.partial.badge,
      tone: "warning",
      body: STUDIO_COPY.partial.body,
    });
  if (version.blocks.sample > 0)
    badges.push({
      key: "sample",
      label: STUDIO_COPY.sample.badge,
      tone: "warning",
      body: STUDIO_COPY.sample.body,
    });
  return badges;
}

export interface ChecksLabel {
  text: string;
  open: number;
  total: number;
  tone: BadgeTone;
}

export function checksLabel(summary: CheckSummary | null): ChecksLabel | null {
  if (summary === null) return null;
  const total = summary.passed + summary.failed + summary.warned;
  const open = summary.failed;
  const passed = summary.passed + summary.warned;
  const text =
    total === 0
      ? "No checks ran"
      : open === 0
        ? `${String(passed)} of ${String(total)} passed`
        : `${String(passed)} of ${String(total)}, ${String(open)} open`;
  return { text, open, total, tone: total === 0 ? "neutral" : open === 0 ? "success" : "warning" };
}

export function fillSummary(blocks: Version["blocks"]): string {
  const parts: string[] = [];
  if (blocks.model > 0) parts.push(`${String(blocks.model)} by a model`);
  if (blocks.default > 0) parts.push(`${String(blocks.default)} by code`);
  if (blocks.user > 0) parts.push(`${String(blocks.user)} by you`);
  const noun = blocks.total === 1 ? "block" : "blocks";
  return parts.length === 0
    ? `${String(blocks.total)} ${noun}`
    : `${String(blocks.total)} ${noun}: ${parts.join(", ")}`;
}

export function shortHash(hash: string): string {
  return hash.slice(0, 12);
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${String(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

const UNITS: readonly [number, string][] = [
  [60, "second"],
  [60, "minute"],
  [24, "hour"],
  [Number.POSITIVE_INFINITY, "day"],
];

export function relativeTime(iso: string, now: number): string {
  let value = Math.round((now - Date.parse(iso)) / 1000);
  if (!Number.isFinite(value)) return "";
  if (value < 45) return "just now";
  for (const [size, unit] of UNITS) {
    if (Math.abs(value) < size) return `${String(value)} ${unit}${value === 1 ? "" : "s"} ago`;
    value = Math.round(value / size);
  }
  return "";
}

export interface ExpiryLabel {
  text: string;
  urgent: boolean;
  expired: boolean;
}

export function expiryLabel(expiresAt: string | null, now: number): ExpiryLabel | null {
  if (expiresAt === null) return null;
  const ms = Date.parse(expiresAt) - now;
  if (!Number.isFinite(ms)) return null;
  if (ms <= 0) return { text: "Expired", urgent: true, expired: true };
  const hours = Math.floor(ms / 3_600_000);
  if (hours < 1) {
    const minutes = Math.max(1, Math.floor(ms / 60_000));
    return { text: `Deleted in ${String(minutes)} min`, urgent: true, expired: false };
  }
  if (hours < 48)
    return {
      text: `Deleted in ${String(hours)} hour${hours === 1 ? "" : "s"}`,
      urgent: hours < 24,
      expired: false,
    };
  const days = Math.floor(hours / 24);
  return { text: `Deleted in ${String(days)} days`, urgent: false, expired: false };
}
