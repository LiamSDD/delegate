import { StudioNotImplementedError } from "@delegate/studio";
import { sampleSpec } from "@delegate/studio/testing";
import { describe, expect, it } from "vitest";

import * as server from "../../server";
import { answerFromProject, createProjectKnowledge, isStudioAssistantReady, runAiFeature } from ".";

describe("studio assistant, until the AI workstream lands", () => {
  const call = { spec: sampleSpec(), input: "When do you walk dogs?", env: {} };

  it("answers nothing and invents nothing", async () => {
    expect(isStudioAssistantReady()).toBe(false);
    expect(() => createProjectKnowledge()).toThrow(StudioNotImplementedError);
    await expect(answerFromProject(call)).rejects.toBeInstanceOf(StudioNotImplementedError);
    await expect(
      runAiFeature({
        ...call,
        feature: {
          id: "summary",
          label: "Summarise",
          inputMaxChars: 500,
          kind: "summarise",
          length: "short",
        },
      }),
    ).rejects.toBeInstanceOf(StudioNotImplementedError);
  });

  it("is reachable through the server entry, where the gateway and the evals import it", () => {
    expect(server.answerFromProject).toBe(answerFromProject);
    expect(server.runAiFeature).toBe(runAiFeature);
    expect(server.createProjectKnowledge).toBe(createProjectKnowledge);
    expect(server.isStudioAssistantReady).toBe(isStudioAssistantReady);
  });
});
