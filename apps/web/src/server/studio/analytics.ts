import { recordAppView } from "@delegate/db/studio-data";
import {
  ANALYTICS_LIMITS,
  analyticsPath,
  BeaconSchema,
  STUDIO_QUOTAS,
  type QuotaStore,
} from "@delegate/studio";
import { z } from "zod";

import type { AppDatabase } from "../db";
import { studioClientAddress } from "./http";
import { studioQuotas } from "./store";

export interface BeaconDeps {
  app: () => Promise<AppDatabase>;
  quotas?: (app: AppDatabase) => QuotaStore;
}

const QUIET = {
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
  "X-Robots-Tag": "noindex, nofollow",
};

function done(status = 204): Response {
  return new Response(null, { status, headers: QUIET });
}

export function beaconUrl(origin: string, projectId: string): string {
  return `${origin}/api/analytics/v1/${projectId}`;
}

export async function handleBeacon(
  request: Request,
  projectId: string,
  deps: BeaconDeps,
): Promise<Response> {
  const method = request.method.toUpperCase();
  if (method === "OPTIONS") return done();
  if (method !== "POST") return done(405);
  if (!z.uuid().safeParse(projectId).success) return done(404);
  const origin = request.headers.get("origin");
  if (origin === null || !/^https:\/\/[a-z0-9.-]+$/.test(origin)) return done();
  const declared = Number(request.headers.get("content-length") ?? "0");
  if (declared > ANALYTICS_LIMITS.bodyBytes) return done(413);
  const text = await request.text().catch(() => "");
  if (text.length > ANALYTICS_LIMITS.bodyBytes) return done(413);
  let raw: unknown;
  try {
    raw = JSON.parse(text) as unknown;
  } catch {
    return done(400);
  }
  const beacon = BeaconSchema.safeParse(raw);
  if (!beacon.success) return done(400);
  const app = await deps.app();
  const address = studioClientAddress(request);
  const rule = STUDIO_QUOTAS["analytics.ip.minute"];
  const allowance = await (deps.quotas ?? studioQuotas)(app).take({
    scope: "analytics.ip.minute",
    subject: address,
    limit: rule.limit,
    windowSeconds: rule.windowSeconds,
  });
  if (!allowance.allowed) return done();
  await recordAppView(app.db, {
    projectId,
    source: beacon.data.source,
    origin,
    path: analyticsPath(beacon.data.path),
    address,
    agent: request.headers.get("user-agent") ?? "",
    error: beacon.data.error ?? null,
  });
  return done();
}
