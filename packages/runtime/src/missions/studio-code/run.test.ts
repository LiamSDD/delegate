import { describe, expect, it } from "vitest";

import { type RunEventDraft } from "../../events";
import { runMission } from "../../server";
import { STUDIO_CODE_NOT_AVAILABLE } from "./run";

describe("studio-code mission, until the code-tier workstream lands", () => {
  it("fails honestly and runs nothing in a sandbox", async () => {
    const events: RunEventDraft[] = [];
    const result = await runMission({
      runId: "run_1",
      missionId: "studio-code",
      input: {
        mode: "create",
        projectId: "00000000-0000-4000-8000-000000000001",
        scaffoldVersionId: "00000000-0000-4000-8000-000000000002",
        brief: "A habit tracker with sign-in",
        templateId: "vite-react",
      },
      context: { audience: "public-demo", classification: "public" },
      env: {},
      emit: (event) => {
        events.push(event);
        return Promise.resolve();
      },
    });
    expect(result.status).toBe("failed");
    expect(events.map((event) => event.type)).toEqual(["run.failed"]);
    expect(events[0]).toMatchObject({
      payload: { error: { code: STUDIO_CODE_NOT_AVAILABLE.code } },
    });
  });
});
