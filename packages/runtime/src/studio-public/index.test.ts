import { StudioNotImplementedError } from "@delegate/studio";
import { describe, expect, it } from "vitest";

import { createPublicPageScanner, isPublicScannerReady } from "../server";

describe("public link runtime parts, until the public-links workstream lands", () => {
  it("are reachable through the server entry and say they are not built", () => {
    expect(isPublicScannerReady()).toBe(false);
    expect(() => createPublicPageScanner()).toThrow(StudioNotImplementedError);
  });
});
