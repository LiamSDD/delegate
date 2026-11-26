import { StudioNotImplementedError } from "@delegate/studio";
import { describe, expect, it } from "vitest";

import type { AppDatabase } from "../db";
import {
  createStudioShipApprovalWaiter,
  isStudioShipApprovalReady,
  STUDIO_SHIP_APPROVAL_KIND,
  STUDIO_SHIP_APPROVAL_STEP,
} from "./ship-approval";

const RUN = "11111111-1111-4111-8111-111111111111";

describe("studio ship approval, until the ship workstream lands", () => {
  it("never approves: the stub waiter rejects instead of deciding for a human", async () => {
    expect(isStudioShipApprovalReady()).toBe(false);
    const waiter = createStudioShipApprovalWaiter({
      app: {} as AppDatabase,
      ctx: { runId: RUN, workspaceId: RUN, userId: RUN },
    });
    await expect(
      waiter({
        approvalId: "ap_1",
        target: "share",
        projectId: RUN,
        versionId: RUN,
        specHash: "a".repeat(64),
        outputHash: "b".repeat(64),
        kitVersion: "1.0.0",
        title: "Share",
        reason: "Publishing always needs approval",
        files: 1,
        bytes: 1,
        verdictArtifactId: "a1",
      }),
    ).rejects.toBeInstanceOf(StudioNotImplementedError);
  });

  it("names the approval row Postgres looks for when it publishes", () => {
    expect(STUDIO_SHIP_APPROVAL_KIND).toBe("studio-ship");
    expect(STUDIO_SHIP_APPROVAL_STEP).toBe("approve");
  });
});
