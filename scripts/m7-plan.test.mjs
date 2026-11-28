import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

const root = fileURLToPath(new URL("..", import.meta.url));
const read = (path) => readFileSync(`${root}${path}`, "utf8");

describe("ADR 0029", () => {
  const path = "docs/adr/0029-embeds.md";

  it("exists and is accepted", () => {
    expect(existsSync(`${root}${path}`)).toBe(true);
    const status = read(path)
      .split("\n")
      .find((line) => line.startsWith("- Status:"));
    expect(status).toMatch(/^- Status: Accepted/);
  });

  it("names the controls every embed task implements", () => {
    const adr = read(path);
    for (const phrase of [
      "frame-ancestors",
      "STUDIO_PUBLIC_ORIGIN",
      "at most 10",
      "s-maxage=60",
      "studio-embed",
    ])
      expect(adr, phrase).toContain(phrase);
  });

  it("is recorded as threat T21 and amends ADR 0017 A3", () => {
    expect(read("docs/SECURITY.md")).toContain("T21");
    expect(read("docs/adr/0017-studio-idea-to-product.md")).toContain("0029-embeds.md");
  });
});
