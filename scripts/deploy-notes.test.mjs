import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

const root = fileURLToPath(new URL("..", import.meta.url));
const deploy = readFileSync(`${root}docs/DEPLOY.md`, "utf8");

function upgradeSection() {
  const start = deploy.indexOf("## Upgrading an existing deployment");
  const end = deploy.indexOf("\n## ", start + 1);
  return start === -1 ? "" : deploy.slice(start, end === -1 ? undefined : end);
}

function newVariables(section) {
  const table = section.slice(section.indexOf("| Variable |"));
  return [...table.matchAll(/^\| `([A-Z][A-Z0-9_]+)` \|/gm)].map((match) => match[1]);
}

describe("docs/DEPLOY.md upgrade notes", () => {
  it("lists the release's new variables", () => {
    expect(newVariables(upgradeSection())).toEqual([
      "DELEGATE_ENCRYPTION_KEY",
      "DELEGATE_STUDIO",
      "DELEGATE_BYOK",
      "DELEGATE_STUDIO_CODE_GUESTS",
    ]);
  });

  it("has an owner step that adds every new variable to .env.example", () => {
    const section = upgradeSection();
    const step = section
      .split("\n")
      .find((line) => /owner/i.test(line) && line.includes("`.env.example`"));
    expect(step).toBeDefined();
    for (const variable of newVariables(section)) expect(step).toContain(`\`${variable}\``);
  });
});
