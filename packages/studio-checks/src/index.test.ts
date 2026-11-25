import { StudioNotImplementedError } from "@delegate/studio";
import { FAKE_CATALOGUE } from "@delegate/studio/testing";
import { describe, expect, it } from "vitest";

import { CHECKS_READY, createPublishGate, createSpecChecker, packageName } from "./index";

describe("@delegate/studio-checks", () => {
  it("exposes its package name", () => {
    expect(packageName).toBe("@delegate/studio-checks");
  });

  it("says it is not ready instead of returning a checker that passes everything", () => {
    expect(CHECKS_READY).toBe(false);
    expect(() => createSpecChecker(FAKE_CATALOGUE)).toThrow(StudioNotImplementedError);
    expect(() => createPublishGate()).toThrow(StudioNotImplementedError);
  });
});
