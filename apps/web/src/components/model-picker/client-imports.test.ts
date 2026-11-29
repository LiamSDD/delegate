import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

const SRC = path.join(import.meta.dirname, "..", "..");

const MODEL_UI = [
  "components/model-picker/model-picker.tsx",
  "components/model-picker/model-menu.tsx",
  "components/settings/models/credential-form.tsx",
  "components/settings/models/models-panel.tsx",
  "components/settings/models/provider-picker.tsx",
  "components/settings/models/role-picker.tsx",
  "components/settings/models/shared.ts",
  "lib/model-picker.ts",
  "lib/models-settings.ts",
];

describe("model picker and Models settings", () => {
  it.each(MODEL_UI)("%s imports the provider catalogue, not the whole runtime", (file) => {
    const source = readFileSync(path.join(SRC, file), "utf8");
    expect(source).not.toMatch(/from "@delegate\/runtime"/);
  });
});
