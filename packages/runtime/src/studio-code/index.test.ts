import { StudioNotImplementedError } from "@delegate/studio";
import { describe, expect, it } from "vitest";

import {
  createCodeSandboxRunner,
  isCodeSandboxReady,
  loadCodeTemplates,
  parseDiagnostics,
} from "../server";

describe("code tier runtime parts, until the code-tier workstream lands", () => {
  it("are reachable through the server entry and say they are not built", () => {
    expect(isCodeSandboxReady()).toBe(false);
    expect(() => createCodeSandboxRunner({} as never)).toThrow(StudioNotImplementedError);
    expect(() => loadCodeTemplates()).toThrow(StudioNotImplementedError);
    expect(() => parseDiagnostics("typescript", "")).toThrow(StudioNotImplementedError);
  });
});
