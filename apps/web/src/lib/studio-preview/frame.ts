import { FRAME_SANDBOX, FrameSourceSchema, type FrameSource } from "@delegate/studio";

import type { BridgeScope } from "./bridge-host";

export const FRAME_REFERRER_POLICY = "no-referrer" as const;
export { FRAME_SANDBOX };

export const FRAME_PERMISSIONS =
  "accelerometer 'none'; camera 'none'; display-capture 'none'; geolocation 'none'; gyroscope 'none'; microphone 'none'; payment 'none'; usb 'none'";

export const FRAME_WIDTHS = {
  phone: { label: "Phone", px: 390 },
  tablet: { label: "Tablet", px: 768 },
  desktop: { label: "Desktop", px: null },
} as const;
export type FrameWidth = keyof typeof FRAME_WIDTHS;

export const BUNDLE_REFRESH_LEAD_MS = 30_000;
export const FRAME_SLOW_LOAD_MS = 15_000;

export function parseFrameSource(source: unknown): FrameSource | null {
  const parsed = FrameSourceSchema.safeParse(source);
  return parsed.success ? parsed.data : null;
}

export function framePageFile(source: FrameSource, path: string): string {
  const page = source.bundle.pages.find((entry) => entry.path === path);
  return page?.file ?? source.bundle.entry;
}

export function frameSrc(source: FrameSource, path: string): string {
  return `${source.bundle.basePath}${framePageFile(source, path)}`;
}

export function frameTitle(source: FrameSource, path: string): string {
  const page = source.bundle.pages.find((entry) => entry.path === path);
  const what = source.mode === "preview" ? "Preview" : "Shared page";
  return page === undefined ? what : `${what}: ${page.title}`;
}

export function bridgeScope(source: FrameSource | null): BridgeScope | null {
  if (source === null) return null;
  return source.mode === "preview"
    ? { mode: "preview", projectId: source.bundle.projectId, token: source.bundle.token }
    : { mode: "hosted", slug: source.bundle.slug };
}

function kitParts(version: string): number[] | null {
  const parts = version.split(".").map(Number);
  return parts.length === 3 && parts.every((part) => Number.isInteger(part) && part >= 0)
    ? parts
    : null;
}

export function isKitNewer(rendered: string | undefined, version: string | undefined): boolean {
  if (rendered === undefined || version === undefined) return false;
  const a = kitParts(rendered);
  const b = kitParts(version);
  if (a === null || b === null) return false;
  for (let index = 0; index < 3; index += 1) {
    const left = a[index] ?? 0;
    const right = b[index] ?? 0;
    if (left !== right) return left > right;
  }
  return false;
}

export function renderedKitVersion(
  source: FrameSource,
  currentKitVersion: string | undefined,
): string | undefined {
  return source.mode === "hosted" ? source.bundle.kitVersion : currentKitVersion;
}

export function msUntilRefresh(expiresAt: string, nowMs: number, refreshes: boolean): number {
  return Date.parse(expiresAt) - (refreshes ? BUNDLE_REFRESH_LEAD_MS : 0) - nowMs;
}
