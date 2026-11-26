import { describe, expect, it } from "vitest";

import { type RunEventDraft } from "../../events";
import { runMission } from "../../server";
import { STUDIO_NOT_AVAILABLE } from "./run";

describe("studio mission, until the generation workstream lands", () => {
  it("fails honestly without calling a model or pretending to build", async () => {
    const events: RunEventDraft[] = [];
    const result = await runMission({
      runId: "run_1",
      missionId: "studio",
      input: {
        mode: "create",
        projectId: "00000000-0000-4000-8000-000000000001",
        scaffoldVersionId: "00000000-0000-4000-8000-000000000002",
        brief: "A habit tracker",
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
    expect(events[0]).toMatchObject({ payload: { error: { code: STUDIO_NOT_AVAILABLE.code } } });
  });
});
