import {
  approvals,
  auditLog,
  recordAudit,
  resolveApproval,
  type TenantTx,
  withTenant,
} from "@delegate/db";
import {
  listPublicLinks,
  publishPublicLink,
  removePublicLink,
  reportPublicLink,
  resolvedToPublicLink,
  resolvePublicLinkRow,
} from "@delegate/db/studio-public";
import { createPublicPageScanner, isPublicScannerReady } from "@delegate/runtime/server";
import {
  decodeDatasetTable,
  ProjectSpecSchema,
  type DatasetTable,
  type PublicApprovalDecision,
  type PublicApprovalDesk,
  type PublicLink,
  type PublicLinkStore,
  type PublicPageScanner,
} from "@delegate/studio";
import { and, desc, eq } from "drizzle-orm";
import { z } from "zod";

import type { AppDatabase } from "../db";
import type { RunContext } from "../runs";
import type { GuestSession } from "../session";

export const PUBLIC_APPROVAL_KIND = "studio-public";
export const PUBLIC_DECISION_ACTION = "studio.public.decision";

export function isPublicLinksReady(): boolean {
  return isPublicScannerReady();
}

export function publicPageScanner(): PublicPageScanner {
  return createPublicPageScanner();
}

export function publicLinkStore(app: AppDatabase, session: GuestSession): PublicLinkStore {
  const inTenant = <T>(work: (tx: TenantTx) => Promise<T>) =>
    withTenant(app.db, session.userId, work);
  return {
    publish(input) {
      return publishPublicLink(inTenant, {
        projectId: input.projectId,
        versionId: input.versionId,
        runId: input.runId,
        specHash: input.specHash,
        outputHash: input.outputHash,
        kitVersion: input.kitVersion,
        scannerVersion: input.scan.scannerVersion,
        slug: input.slug,
        address: input.address,
      });
    },
    async resolve(slug) {
      const row = await inTenant((tx) => resolvePublicLinkRow(tx, slug));
      if (row === null) return null;
      const spec = ProjectSpecSchema.parse(row.spec);
      const datasets = new Map<string, DatasetTable>();
      for (const blob of row.blobs) {
        const table = decodeDatasetTable(Buffer.from(blob.bytes, "base64"));
        if (table !== null) datasets.set(blob.sha256, table);
      }
      return { link: resolvedToPublicLink(row), spec, datasets };
    },
    async report(input) {
      const result = await inTenant((tx) =>
        reportPublicLink(tx, {
          slug: input.slug,
          reporter: input.reporterHash,
          reason: input.reason,
          ...(input.note === undefined ? {} : { note: input.note }),
        }),
      );
      return { recorded: result.recorded, suspended: result.suspended };
    },
    remove(linkId) {
      return inTenant((tx) => removePublicLink(tx, linkId));
    },
  };
}

export function listProjectPublicLinks(
  app: AppDatabase,
  session: GuestSession,
  projectId: string,
): Promise<PublicLink[]> {
  return withTenant(app.db, session.userId, (tx) => listPublicLinks(tx, projectId));
}

const ActionSchema = z.object({
  kind: z.literal(PUBLIC_APPROVAL_KIND),
  approvalId: z.string().min(1),
  projectId: z.uuid(),
  versionId: z.uuid(),
  specHash: z.string(),
  outputHash: z.string(),
  kitVersion: z.string(),
  origin: z.string(),
  banner: z.string(),
  hours: z.number(),
  pages: z.number(),
  files: z.number(),
  bytes: z.number(),
});
export type PublicApprovalAction = z.infer<typeof ActionSchema>;

export const DecisionDetailsSchema = z.object({
  decision: z.enum(["approved", "rejected"]),
  actor: z.object({ type: z.enum(["member", "guest", "agent", "system"]), id: z.string() }),
  reason: z.string().max(500).optional(),
});
export type DecisionDetails = z.infer<typeof DecisionDetailsSchema>;

export interface PendingPublicApproval {
  rowId: string;
  status: "pending" | "approved" | "rejected" | "expired";
  action: PublicApprovalAction;
}

export async function publicApprovalOf(
  app: AppDatabase,
  userId: string,
  runId: string,
): Promise<PendingPublicApproval | null> {
  if (!z.uuid().safeParse(runId).success) return null;
  const rows = await withTenant(app.db, userId, (tx) =>
    tx
      .select({ id: approvals.id, status: approvals.status, action: approvals.action })
      .from(approvals)
      .where(eq(approvals.runId, runId))
      .orderBy(desc(approvals.requestedAt)),
  );
  for (const row of rows) {
    const action = ActionSchema.safeParse(row.action);
    if (action.success)
      return {
        rowId: row.id,
        status: row.status,
        action: action.data,
      };
  }
  return null;
}

export class PublicDecisionError extends Error {
  override readonly name = "PublicDecisionError";
  constructor(readonly code: "forbidden" | "already_resolved") {
    super(code);
  }
}

function postgresCode(error: unknown): string | null {
  let current: unknown = error;
  for (let depth = 0; depth < 4 && current instanceof Error; depth += 1) {
    const code = (current as Error & { code?: unknown }).code;
    if (typeof code === "string" && /^[0-9A-Z]{5}$/.test(code)) return code;
    current = current.cause;
  }
  return null;
}

export async function recordPublicDecision(
  app: AppDatabase,
  ctx: RunContext,
  rowId: string,
  details: DecisionDetails,
  action: string = PUBLIC_DECISION_ACTION,
): Promise<void> {
  try {
    await withTenant(app.db, ctx.userId, async (tx) => {
      await resolveApproval(tx, rowId, details.decision);
      await recordAudit(tx, {
        workspaceId: ctx.workspaceId,
        action,
        target: `run:${ctx.runId}`,
        decision: "n/a",
        approvalId: rowId,
        details: { ...details },
      });
    });
  } catch (error: unknown) {
    const code = postgresCode(error);
    if (code === "42501" || code === "02000" || code === "P0002")
      throw new PublicDecisionError("forbidden");
    if (code === "55000") throw new PublicDecisionError("already_resolved");
    throw error;
  }
}

export function publicApprovalDesk(app: AppDatabase, ctx: RunContext): PublicApprovalDesk {
  const find = async (approvalId: string) => {
    const rows = await withTenant(app.db, ctx.userId, (tx) =>
      tx
        .select({ id: approvals.id, status: approvals.status, action: approvals.action })
        .from(approvals)
        .where(and(eq(approvals.runId, ctx.runId), eq(approvals.stepId, "approve"))),
    );
    return rows.find((row) => ActionSchema.safeParse(row.action).data?.approvalId === approvalId);
  };
  return {
    async open(request) {
      if ((await find(request.approvalId)) !== undefined) return;
      const { stepId, ...rest } = request;
      const action: PublicApprovalAction = { kind: PUBLIC_APPROVAL_KIND, ...rest };
      await withTenant(app.db, ctx.userId, (tx) =>
        tx.insert(approvals).values({
          runId: ctx.runId,
          workspaceId: ctx.workspaceId,
          stepId,
          action,
        }),
      );
    },
    async decision(approvalId): Promise<PublicApprovalDecision | null> {
      const row = await find(approvalId);
      if (row === undefined || row.status === "pending") return null;
      const [entry] = await withTenant(app.db, ctx.userId, (tx) =>
        tx
          .select({ details: auditLog.details })
          .from(auditLog)
          .where(and(eq(auditLog.approvalId, row.id), eq(auditLog.action, PUBLIC_DECISION_ACTION)))
          .orderBy(desc(auditLog.id))
          .limit(1),
      );
      const details = DecisionDetailsSchema.safeParse(entry?.details);
      if (details.success)
        return {
          decision: details.data.decision,
          decidedBy: details.data.actor,
          ...(details.data.reason === undefined ? {} : { reason: details.data.reason }),
        };
      return {
        decision: row.status === "approved" ? "approved" : "rejected",
        decidedBy: { type: "system", id: "studio-public-approval" },
      };
    },
  };
}
