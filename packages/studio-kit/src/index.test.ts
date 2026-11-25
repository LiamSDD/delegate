import { KitVersionSchema, StudioNotImplementedError } from "@delegate/studio";
import { describe, expect, it } from "vitest";

import {
  createKitCompiler,
  createKitScaffolder,
  isKitReady,
  KIT_VERSION,
  packageName,
} from "./index";

describe("@delegate/studio-kit", () => {
  it("exposes its package name and a well-formed kit version", () => {
    expect(packageName).toBe("@delegate/studio-kit");
    expect(KitVersionSchema.safeParse(KIT_VERSION).success).toBe(true);
  });

  it("says it is not ready instead of returning a pretend compiler", () => {
    expect(isKitReady()).toBe(false);
    expect(() => createKitCompiler()).toThrow(StudioNotImplementedError);
    expect(() => createKitScaffolder()).toThrow(StudioNotImplementedError);
  });
});
