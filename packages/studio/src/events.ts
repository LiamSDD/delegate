import { z } from "zod";

import { KitVersionSchema, Sha256Schema, SlugSchema, type StudioEventType } from "./ids";
import { CheckIdSchema } from "./checks";
import { UnitResultSchema } from "./mission";
import { PublicationSlugSchema, ShipTargetSchema, StudioShipResultSchema } from "./ship";
import { GenerationModeSchema } from "./spec";
import { CheckSummarySchema, VersionStatusSchema } from "./version";

const id = z.string().min(1);

const StudioActorSchema = z.object({
  type: z.enum(["member", "guest", "agent", "system"]),
  id,
});

export const StudioUnitSettledPayloadSchema = UnitResultSchema;
export type StudioUnitSettledPayload = z.infer<typeof StudioUnitSettledPayloadSchema>;

export const StudioVersionCommittedPayloadSchema = z.strictObject({
  projectId: z.uuid(),
  versionId: z.uuid(),
  number: z.number().int().nonnegative(),
  parentVersionId: z.uuid().nullable(),
  specHash: Sha256Schema,
  outputHash: Sha256Schema,
  kitVersion: KitVersionSchema,
  mode: GenerationModeSchema,
  status: VersionStatusSchema,
  blocks: z.strictObject({
    total: z.number().int().nonnegative(),
    model: z.number().int().nonnegative(),
    default: z.number().int().nonnegative(),
    user: z.number().int().nonnegative(),
    sample: z.number().int().nonnegative(),
  }),
  artifactId: id.optional(),
});
export type StudioVersionCommittedPayload = z.infer<typeof StudioVersionCommittedPayloadSchema>;

export const StudioChecksReportedPayloadSchema = z.strictObject({
  specHash: Sha256Schema,
  outputHash: Sha256Schema,
  round: z.number().int().nonnegative(),
  summary: CheckSummarySchema,
  gate: z.enum(["pass", "fail"]),
  failing: z
    .array(
      z.strictObject({
        checkId: CheckIdSchema,
        pageId: SlugSchema.optional(),
        blockId: SlugSchema.optional(),
      }),
    )
    .max(40),
  artifactId: id,
});
export type StudioChecksReportedPayload = z.infer<typeof StudioChecksReportedPayloadSchema>;

export const StudioShipRequestedPayloadSchema = z.strictObject({
  approvalId: id,
  target: ShipTargetSchema,
  projectId: z.uuid(),
  versionId: z.uuid(),
  specHash: Sha256Schema,
  outputHash: Sha256Schema,
  kitVersion: KitVersionSchema,
  title: z.string().min(1).max(200),
  reason: z.string().min(1).max(500),
  files: z.number().int().positive().max(64),
  bytes: z.number().int().positive(),
  verdictArtifactId: id,
  expiresAt: z.iso.datetime({ offset: true }).optional(),
  repo: z.string().min(3).max(200).optional(),
  base: z.string().min(1).max(250).optional(),
  branch: z.string().min(1).max(250).optional(),
});
export type StudioShipRequestedPayload = z.infer<typeof StudioShipRequestedPayloadSchema>;

export const StudioShipDecidedPayloadSchema = z.strictObject({
  approvalId: id,
  decision: z.enum(["approved", "rejected"]),
  decidedBy: StudioActorSchema,
  specHash: Sha256Schema,
  reason: z.string().max(500).optional(),
});
export type StudioShipDecidedPayload = z.infer<typeof StudioShipDecidedPayloadSchema>;

export const StudioShippedPayloadSchema = z.strictObject({
  target: ShipTargetSchema,
  projectId: z.uuid(),
  versionId: z.uuid(),
  specHash: Sha256Schema,
  outputHash: Sha256Schema,
  publication: z
    .strictObject({
      publicationId: z.uuid(),
      slug: PublicationSlugSchema,
      expiresAt: z.iso.datetime({ offset: true }),
    })
    .optional(),
  pullRequest: StudioShipResultSchema.shape.pullRequest,
});
export type StudioShippedPayload = z.infer<typeof StudioShippedPayloadSchema>;

export const STUDIO_EVENT_PAYLOADS = {
  "studio.unit.settled": StudioUnitSettledPayloadSchema,
  "studio.version.committed": StudioVersionCommittedPayloadSchema,
  "studio.checks.reported": StudioChecksReportedPayloadSchema,
  "studio.ship.requested": StudioShipRequestedPayloadSchema,
  "studio.ship.decided": StudioShipDecidedPayloadSchema,
  "studio.shipped": StudioShippedPayloadSchema,
} as const satisfies Record<StudioEventType, z.ZodType>;

export type StudioEventLike =
  | { type: "studio.unit.settled"; seq: number; payload: StudioUnitSettledPayload }
  | { type: "studio.version.committed"; seq: number; payload: StudioVersionCommittedPayload }
  | { type: "studio.checks.reported"; seq: number; payload: StudioChecksReportedPayload }
  | { type: "studio.ship.requested"; seq: number; payload: StudioShipRequestedPayload }
  | { type: "studio.ship.decided"; seq: number; payload: StudioShipDecidedPayload }
  | { type: "studio.shipped"; seq: number; payload: StudioShippedPayload };

export interface StudioShipState extends StudioShipRequestedPayload {
  seq: number;
  status: "pending" | "approved" | "rejected";
  decidedBy?: z.infer<typeof StudioActorSchema>;
  decisionReason?: string;
  shipped?: StudioShippedPayload;
}

export interface StudioRunState {
  units: {
    settled: number;
    model: number;
    default: number;
    user: number;
    failures: number;
    ids: string[];
  };
  version?: StudioVersionCommittedPayload & { seq: number };
  checks?: StudioChecksReportedPayload & { seq: number };
  ship?: StudioShipState;
}

export function emptyStudioState(): StudioRunState {
  return { units: { settled: 0, model: 0, default: 0, user: 0, failures: 0, ids: [] } };
}

export class StudioEventOrderError extends Error {
  override readonly name = "StudioEventOrderError";
}

export function foldStudioEvent(
  previous: StudioRunState | undefined,
  event: StudioEventLike,
): StudioRunState {
  const state = previous ?? emptyStudioState();
  switch (event.type) {
    case "studio.unit.settled": {
      if (state.units.ids.includes(event.payload.unitId)) return state;
      return {
        ...state,
        units: {
          settled: state.units.settled + 1,
          model: state.units.model + (event.payload.source === "model" ? 1 : 0),
          default: state.units.default + (event.payload.source === "default" ? 1 : 0),
          user: state.units.user + (event.payload.source === "user" ? 1 : 0),
          failures: state.units.failures + event.payload.failures.length,
          ids: [...state.units.ids, event.payload.unitId],
        },
      };
    }
    case "studio.version.committed":
      if (state.version !== undefined && state.version.status !== "scaffold")
        throw new StudioEventOrderError(
          `studio.version.committed at seq ${String(event.seq)} after the run already committed its version`,
        );
      return { ...state, version: { ...event.payload, seq: event.seq } };
    case "studio.checks.reported":
      return { ...state, checks: { ...event.payload, seq: event.seq } };
    case "studio.ship.requested":
      if (state.ship !== undefined)
        throw new StudioEventOrderError(
          `studio.ship.requested at seq ${String(event.seq)} repeats a ship request`,
        );
      return { ...state, ship: { ...event.payload, seq: event.seq, status: "pending" } };
    case "studio.ship.decided": {
      const ship = state.ship;
      if (ship?.approvalId !== event.payload.approvalId || ship.status !== "pending")
        throw new StudioEventOrderError(
          `studio.ship.decided at seq ${String(event.seq)} has no pending request`,
        );
      if (event.payload.specHash !== ship.specHash)
        throw new StudioEventOrderError(
          `studio.ship.decided at seq ${String(event.seq)} approves a different version than was shown`,
        );
      return {
        ...state,
        ship: {
          ...ship,
          status: event.payload.decision,
          decidedBy: event.payload.decidedBy,
          ...(event.payload.reason === undefined ? {} : { decisionReason: event.payload.reason }),
        },
      };
    }
    case "studio.shipped": {
      const ship = state.ship;
      if (ship?.status !== "approved")
        throw new StudioEventOrderError(
          `studio.shipped at seq ${String(event.seq)} without an approved ship request`,
        );
      if (
        event.payload.specHash !== ship.specHash ||
        event.payload.outputHash !== ship.outputHash ||
        event.payload.target !== ship.target
      )
        throw new StudioEventOrderError(
          `studio.shipped at seq ${String(event.seq)} does not match the approved request`,
        );
      return { ...state, ship: { ...ship, shipped: event.payload } };
    }
  }
}

export function settledUnits(
  events: readonly { type: string; payload: unknown }[],
): Map<string, StudioUnitSettledPayload> {
  const units = new Map<string, StudioUnitSettledPayload>();
  for (const event of events) {
    if (event.type !== "studio.unit.settled") continue;
    const parsed = StudioUnitSettledPayloadSchema.safeParse(event.payload);
    if (parsed.success && !units.has(parsed.data.unitId))
      units.set(parsed.data.unitId, parsed.data);
  }
  return units;
}
