import { StudioNotImplementedError } from "@delegate/studio";
import { describe, expect, it } from "vitest";

import { createDeployHandoff, isFullStackReady, smokeHarnessSource } from "../server";

describe("full-stack runtime parts, until the full-stack workstream lands", () => {
  it("are reachable through the server entry and say they are not built", () => {
    expect(isFullStackReady()).toBe(false);
    expect(() =>
      smokeHarnessSource({ steps: [{ kind: "checkout", expect: "stub-success" }] }),
    ).toThrow(StudioNotImplementedError);
    expect(() =>
      createDeployHandoff({
        repository: "o/r",
        pullRequestUrl: null,
        env: { vars: [] },
        files: [],
      }),
    ).toThrow(StudioNotImplementedError);
  });
});
