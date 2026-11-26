import {
  StudioShipVerdictArtifactSchema,
  type RunEvent,
  type StudioShipVerdictArtifact,
} from "@delegate/runtime";
import {
  STUDIO_ARTIFACT_KINDS,
  STUDIO_COPY,
  StudioShipRequestedPayloadSchema,
  StudioShipResultSchema,
  type PublishFinding,
  type ShipTarget,
  type StudioShipRequestedPayload,
  type StudioShipResult,
} from "@delegate/studio";
import { z } from "zod";

export type ShipRunState =
  | "checking"
  | "awaiting_approval"
  | "shipping"
  | "published"
  | "pull_request_opened"
  | "rejected"
  | "blocked"
  | "not_authorised"
  | "failed";

export interface ShipVerdictView {
  allowed: boolean;
  integrity: string | null;
  checks: StudioShipVerdictArtifact["checks"];
  findings: PublishFinding[];
  outboundHosts: string[];
  files: number;
  bytes: number;
  kitVersion: string;
  kitUpdated: boolean;
}

export interface ShipRunView {
  runId: string;
  target: ShipTarget;
  projectId: string;
  versionId: string;
  state: ShipRunState;
  request: StudioShipRequestedPayload | null;
  verdict: ShipVerdictView | null;
  result: StudioShipResult | null;
  error: { code: string; message: string } | null;
  consent: string;
}

const FailedSchema = z.object({ error: z.object({ code: z.string(), message: z.string() }) });

export const SETTLED_SHIP_STATES: ReadonlySet<ShipRunState> = new Set([
  "published",
  "pull_request_opened",
  "rejected",
  "blocked",
  "not_authorised",
  "failed",
]);

export function foldShipRun(input: {
  runId: string;
  target: ShipTarget;
  projectId: string;
  versionId: string;
  events: readonly RunEvent[];
}): ShipRunView {
  let request: StudioShipRequestedPayload | null = null;
  let verdict: ShipVerdictView | null = null;
  let result: StudioShipResult | null = null;
  let error: { code: string; message: string } | null = null;
  let decided: "approved" | "rejected" | null = null;
  let completed = false;
  for (const event of input.events) {
    if (event.type === "studio.ship.requested") {
      const parsed = StudioShipRequestedPayloadSchema.safeParse(event.payload);
      if (parsed.success) request = parsed.data;
    } else if (event.type === "studio.ship.decided") {
      decided = event.payload.decision;
    } else if (event.type === "artifact.created") {
      if (event.payload.kind === STUDIO_ARTIFACT_KINDS.verdict) {
        const parsed = StudioShipVerdictArtifactSchema.safeParse(event.payload.content);
        if (parsed.success)
          verdict = {
            allowed: parsed.data.verdict.allowed && parsed.data.integrity === null,
            integrity: parsed.data.integrity,
            checks: parsed.data.checks,
            findings: parsed.data.verdict.findings,
            outboundHosts: parsed.data.verdict.outboundHosts,
            files: parsed.data.files.length,
            bytes: parsed.data.bytes,
            kitVersion: parsed.data.kitVersion,
            kitUpdated: parsed.data.kitUpdated,
          };
      } else if (event.payload.kind === STUDIO_ARTIFACT_KINDS.shipResult) {
        const parsed = StudioShipResultSchema.safeParse(event.payload.content);
        if (parsed.success) result = parsed.data;
      }
    } else if (event.type === "run.failed") {
      const parsed = FailedSchema.safeParse(event.payload);
      error = parsed.success
        ? parsed.data.error
        : { code: "failed", message: "The ship run failed. Nothing was shipped." };
    } else if (event.type === "run.completed") completed = true;
  }
  const state: ShipRunState =
    result !== null && result.status !== "blocked"
      ? result.status === "pull_request_opened"
        ? "pull_request_opened"
        : result.status
      : result?.status === "blocked"
        ? "blocked"
        : error !== null
          ? "failed"
          : completed
            ? "rejected"
            : request === null
              ? "checking"
              : decided === null
                ? "awaiting_approval"
                : decided === "approved"
                  ? "shipping"
                  : "rejected";
  return {
    runId: input.runId,
    target: input.target,
    projectId: input.projectId,
    versionId: input.versionId,
    state,
    request,
    verdict,
    result,
    error,
    consent: STUDIO_COPY.shareIsConsent,
  };
}
