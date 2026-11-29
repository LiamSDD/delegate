import { z } from "zod";

import {
  StudioAttachmentsReadPayloadSchema,
  type StudioAttachmentsReadPayload,
} from "./attachments";

import { KitVersionSchema, Sha256Schema, SlugSchema, type StudioEventType } from "./ids";
import { CheckIdSchema } from "./checks";
import {
  CodeTemplateIdSchema,
  CodeUnitResultSchema,
  CodeVersionStatusSchema,
  SandboxJobReportSchema,
  TemplateVersionSchema,
  type CodeUnitResult,
  type SandboxJobReport,
} from "./code";
import { EmbedScanResultSchema } from "./embed";
import { PublicScanResultSchema, type PublicScanResult } from "./public";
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

export const StudioCodeUnitSettledPayloadSchema = CodeUnitResultSchema;
export type StudioCodeUnitSettledPayload = CodeUnitResult;

export const StudioCodeVersionCommittedPayloadSchema = z.strictObject({
  projectId: z.uuid(),
  versionId: z.uuid(),
  number: z.number().int().nonnegative(),
  parentVersionId: z.uuid().nullable(),
  templateId: CodeTemplateIdSchema,
  templateVersion: TemplateVersionSchema,
  sourceHash: Sha256Schema,
  status: CodeVersionStatusSchema,
  buildHash: Sha256Schema.nullable(),
  files: z.strictObject({
    total: z.number().int().nonnegative(),
    template: z.number().int().nonnegative(),
    model: z.number().int().nonnegative(),
    default: z.number().int().nonnegative(),
    user: z.number().int().nonnegative(),
  }),
  artifactId: id.optional(),
});
export type StudioCodeVersionCommittedPayload = z.infer<
  typeof StudioCodeVersionCommittedPayloadSchema
>;

export const StudioSandboxReportedPayloadSchema = SandboxJobReportSchema;
export type StudioSandboxReportedPayload = SandboxJobReport;

export const StudioPublicScannedPayloadSchema = PublicScanResultSchema;
export type StudioPublicScannedPayload = PublicScanResult;

export const StudioPublicPublishedPayloadSchema = z.strictObject({
  linkId: z.uuid(),
  slug: PublicationSlugSchema,
  projectId: z.uuid(),
  versionId: z.uuid(),
  specHash: Sha256Schema,
  outputHash: Sha256Schema,
  expiresAt: z.iso.datetime({ offset: true }),
});
export type StudioPublicPublishedPayload = z.infer<typeof StudioPublicPublishedPayloadSchema>;

export const StudioEmbedScannedPayloadSchema = z.strictObject({
  embedId: z.uuid(),
  versionId: z.uuid(),
  ...EmbedScanResultSchema.shape,
});
export type StudioEmbedScannedPayload = z.infer<typeof StudioEmbedScannedPayloadSchema>;

export const StudioEmbedActivatedPayloadSchema = z.strictObject({
  embedId: z.uuid(),
  versionId: z.uuid(),
  outputHash: Sha256Schema,
  files: z.number().int().positive().max(64),
  bytes: z.number().int().positive().max(2_097_152),
});
export type StudioEmbedActivatedPayload = z.infer<typeof StudioEmbedActivatedPayloadSchema>;

export const StudioEmbedRevokedPayloadSchema = z.strictObject({
  embedId: z.uuid(),
});
export type StudioEmbedRevokedPayload = z.infer<typeof StudioEmbedRevokedPayloadSchema>;

export const STUDIO_EVENT_PAYLOADS = {
  "studio.unit.settled": StudioUnitSettledPayloadSchema,
  "studio.version.committed": StudioVersionCommittedPayloadSchema,
  "studio.checks.reported": StudioChecksReportedPayloadSchema,
  "studio.ship.requested": StudioShipRequestedPayloadSchema,
  "studio.ship.decided": StudioShipDecidedPayloadSchema,
  "studio.shipped": StudioShippedPayloadSchema,
  "studio.code.unit.settled": StudioCodeUnitSettledPayloadSchema,
  "studio.code.version.committed": StudioCodeVersionCommittedPayloadSchema,
  "studio.sandbox.reported": StudioSandboxReportedPayloadSchema,
  "studio.public.scanned": StudioPublicScannedPayloadSchema,
  "studio.public.published": StudioPublicPublishedPayloadSchema,
  "studio.embed.scanned": StudioEmbedScannedPayloadSchema,
  "studio.embed.activated": StudioEmbedActivatedPayloadSchema,
  "studio.embed.revoked": StudioEmbedRevokedPayloadSchema,
  "studio.attachments.read": StudioAttachmentsReadPayloadSchema,
} as const satisfies Record<StudioEventType, z.ZodType>;

export type StudioEventLike =
  | { type: "studio.unit.settled"; seq: number; payload: StudioUnitSettledPayload }
  | { type: "studio.version.committed"; seq: number; payload: StudioVersionCommittedPayload }
  | { type: "studio.checks.reported"; seq: number; payload: StudioChecksReportedPayload }
  | { type: "studio.ship.requested"; seq: number; payload: StudioShipRequestedPayload }
  | { type: "studio.ship.decided"; seq: number; payload: StudioShipDecidedPayload }
  | { type: "studio.shipped"; seq: number; payload: StudioShippedPayload }
  | { type: "studio.code.unit.settled"; seq: number; payload: StudioCodeUnitSettledPayload }
  | {
      type: "studio.code.version.committed";
      seq: number;
      payload: StudioCodeVersionCommittedPayload;
    }
  | { type: "studio.sandbox.reported"; seq: number; payload: StudioSandboxReportedPayload }
  | { type: "studio.public.scanned"; seq: number; payload: StudioPublicScannedPayload }
  | { type: "studio.public.published"; seq: number; payload: StudioPublicPublishedPayload }
  | { type: "studio.embed.scanned"; seq: number; payload: StudioEmbedScannedPayload }
  | { type: "studio.embed.activated"; seq: number; payload: StudioEmbedActivatedPayload }
  | { type: "studio.embed.revoked"; seq: number; payload: StudioEmbedRevokedPayload }
  | { type: "studio.attachments.read"; seq: number; payload: StudioAttachmentsReadPayload };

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
  code?: StudioCodeState;
  public?: StudioPublicState;
  embed?: StudioEmbedState;
  attachments?: StudioAttachmentsReadPayload & { seq: number };
}

export interface StudioCodeState {
  files: {
    settled: number;
    template: number;
    model: number;
    default: number;
    user: number;
    ids: string[];
  };
  version?: StudioCodeVersionCommittedPayload & { seq: number };
  sandbox?: StudioSandboxReportedPayload & { seq: number };
  sandboxJobs: number;
  cpuMsCharged: number;
}

export interface StudioPublicState {
  scan?: StudioPublicScannedPayload & { seq: number };
  published?: StudioPublicPublishedPayload & { seq: number };
}

export interface StudioEmbedState {
  scan?: StudioEmbedScannedPayload & { seq: number };
  activated?: StudioEmbedActivatedPayload & { seq: number };
  revoked: boolean;
}

function emptyCodeState(): StudioCodeState {
  return {
    files: { settled: 0, template: 0, model: 0, default: 0, user: 0, ids: [] },
    sandboxJobs: 0,
    cpuMsCharged: 0,
  };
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
    case "studio.code.unit.settled": {
      const code = state.code ?? emptyCodeState();
      if (code.files.ids.includes(event.payload.unitId)) return state;
      const source = event.payload.source;
      return {
        ...state,
        code: {
          ...code,
          files: {
            ...code.files,
            settled: code.files.settled + 1,
            [source]: code.files[source] + 1,
            ids: [...code.files.ids, event.payload.unitId],
          },
        },
      };
    }
    case "studio.code.version.committed": {
      const code = state.code ?? emptyCodeState();
      if (code.version !== undefined && code.version.status !== "scaffold")
        throw new StudioEventOrderError(
          `studio.code.version.committed at seq ${String(event.seq)} after the run already committed its version`,
        );
      return { ...state, code: { ...code, version: { ...event.payload, seq: event.seq } } };
    }
    case "studio.sandbox.reported": {
      const code = state.code ?? emptyCodeState();
      return {
        ...state,
        code: {
          ...code,
          sandbox: { ...event.payload, seq: event.seq },
          sandboxJobs: code.sandboxJobs + 1,
          cpuMsCharged: code.cpuMsCharged + event.payload.cpuMsCharged,
        },
      };
    }
    case "studio.public.scanned":
      if (state.public?.published !== undefined)
        throw new StudioEventOrderError(
          `studio.public.scanned at seq ${String(event.seq)} after the link was published`,
        );
      return { ...state, public: { ...state.public, scan: { ...event.payload, seq: event.seq } } };
    case "studio.public.published": {
      const scan = state.public?.scan;
      if (scan?.verdict !== "publish")
        throw new StudioEventOrderError(
          `studio.public.published at seq ${String(event.seq)} without a passing safety scan`,
        );
      if (
        state.public?.published !== undefined ||
        scan.specHash !== event.payload.specHash ||
        scan.outputHash !== event.payload.outputHash
      )
        throw new StudioEventOrderError(
          `studio.public.published at seq ${String(event.seq)} does not match the scanned bytes or repeats a publish`,
        );
      return {
        ...state,
        public: { ...state.public, published: { ...event.payload, seq: event.seq } },
      };
    }
    case "studio.embed.scanned": {
      const embed = state.embed ?? { revoked: false };
      if (embed.activated !== undefined || embed.revoked)
        throw new StudioEventOrderError(
          `studio.embed.scanned at seq ${String(event.seq)} after the embed was activated or revoked`,
        );
      return { ...state, embed: { ...embed, scan: { ...event.payload, seq: event.seq } } };
    }
    case "studio.embed.activated": {
      const embed = state.embed ?? { revoked: false };
      const scan = embed.scan;
      if (scan?.verdict !== "publish")
        throw new StudioEventOrderError(
          `studio.embed.activated at seq ${String(event.seq)} without a passing safety scan`,
        );
      if (
        embed.activated !== undefined ||
        embed.revoked ||
        scan.embedId !== event.payload.embedId ||
        scan.versionId !== event.payload.versionId ||
        scan.outputHash !== event.payload.outputHash
      )
        throw new StudioEventOrderError(
          `studio.embed.activated at seq ${String(event.seq)} does not match the scanned bytes, repeats an activation or follows a revocation`,
        );
      return { ...state, embed: { ...embed, activated: { ...event.payload, seq: event.seq } } };
    }
    case "studio.embed.revoked":
      return { ...state, embed: { ...(state.embed ?? {}), revoked: true } };
    case "studio.attachments.read":
      return { ...state, attachments: { ...event.payload, seq: event.seq } };
  }
}

export function attachmentsRead(
  events: readonly { type: string; payload: unknown }[],
): StudioAttachmentsReadPayload | undefined {
  for (const event of events) {
    if (event.type !== "studio.attachments.read") continue;
    const parsed = StudioAttachmentsReadPayloadSchema.safeParse(event.payload);
    if (parsed.success) return parsed.data;
  }
  return undefined;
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
