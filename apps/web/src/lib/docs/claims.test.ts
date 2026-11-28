import { describe, expect, it } from "vitest";

import { STUDIO } from "@/flags";

import { readRepoText } from "./repo";

const DOCS = [
  "README.md",
  "SPEC.md",
  "docs/SECURITY.md",
  "docs/PROGRESS.md",
  "docs/guides/privacy-and-retention.md",
  "docs/guides/policy-and-approvals.md",
  "docs/adr/0003-zero-cost-model-routing.md",
];

function terms(providerId: string): string {
  const config = JSON.parse(readRepoText("config/models.json")) as {
    providers: { id: string; terms: string }[];
  };
  const provider = config.providers.find((entry) => entry.id === providerId);
  if (provider === undefined) throw new Error(`${providerId} is not in config/models.json`);
  return provider.terms;
}

describe("documentation claims follow the code", () => {
  it("promises sharing to every visitor through public links now that they are on", () => {
    expect(STUDIO.publicLinks).toBe(true);
    for (const path of DOCS)
      expect(readRepoText(path), path).not.toMatch(
        /Studio sharing waits on public links|off on the hosted site until the separate origin exists/i,
      );
    expect(readRepoText("README.md")).toMatch(/shared with everyone through 72-hour public links/i);
    expect(readRepoText("docs/SECURITY.md")).toMatch(/owner question/i);
  });

  it("says NVIDIA serves the hosted site while its terms allow the public path", () => {
    expect(terms("nvidia")).toBe("public-demo-ok");
    for (const path of DOCS)
      expect(readRepoText(path), path).not.toMatch(
        /NVIDIA's trial\) stay off the public path|NVIDIA's trial tier is evaluation-only by its terms and is used for owner-run evals and recordings only|Providers whose free tier is for evaluation only stay off the hosted site because their terms require it/i,
      );
    expect(readRepoText("docs/SECURITY.md")).toMatch(/NVIDIA serves the hosted site/);
    expect(readRepoText("SPEC.md")).toMatch(/NVIDIA serves the hosted site/);
  });
});
