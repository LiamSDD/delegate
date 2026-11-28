import { KitCatalogueSchema, KitVersionSchema, kitCompatible } from "@delegate/studio";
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
    expect(kitCompatible(KIT_VERSION, "1.9.0")).toBe(true);
  });

  it("is ready and returns the real compiler and scaffolder", () => {
    expect(isKitReady()).toBe(true);
    const compiler = createKitCompiler();
    expect(KitCatalogueSchema.safeParse(compiler.catalogue()).success).toBe(true);
    expect(compiler.appRuntime()?.stepBudget).toBeGreaterThan(0);
    expect(createKitScaffolder().detectArchetype("A habit tracker")).toBe("tracker");
  });
});
