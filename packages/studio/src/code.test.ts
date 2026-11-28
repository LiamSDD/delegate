import { describe, expect, test } from "vitest";

import { CODE_TEMPLATE_IDS, CodeTemplateIdSchema } from "./code";

describe("code template ids", () => {
  test("list the full-stack, API, CLI and browser extension templates", () => {
    expect(CODE_TEMPLATE_IDS).toEqual([
      "vite-react",
      "next-app",
      "next-fullstack",
      "node-api",
      "node-cli",
      "browser-extension",
    ]);
    expect(CodeTemplateIdSchema.safeParse("browser-extension").success).toBe(true);
    expect(CodeTemplateIdSchema.safeParse("python-flask").success).toBe(false);
  });
});
