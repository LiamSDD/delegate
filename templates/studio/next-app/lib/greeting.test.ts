import { describe, expect, it } from "vitest";

import { greeting } from "./greeting";

describe("greeting", () => {
  it("greets by name and falls back when the name is blank", () => {
    expect(greeting(" Ada ")).toBe("Hello, Ada");
    expect(greeting("  ")).toBe("Hello");
  });
});
