import type { AwaitStudioShipApproval } from "@delegate/runtime/server";
import { StudioNotImplementedError } from "@delegate/studio";

import type { AppDatabase } from "../db";
import type { RunContext } from "../runs";

export const STUDIO_SHIP_APPROVAL_STEP = "approve";
export const STUDIO_SHIP_APPROVAL_KIND = "studio-ship";

export function isStudioShipApprovalReady(): boolean {
  return false;
}

export function createStudioShipApprovalWaiter(_deps: {
  app: AppDatabase;
  ctx: RunContext;
}): AwaitStudioShipApproval {
  return () => Promise.reject(new StudioNotImplementedError("ship approval"));
}
