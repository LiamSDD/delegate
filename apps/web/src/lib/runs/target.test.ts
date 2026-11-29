import { describe, expect, it } from "vitest";

import { repoTarget, runName, runTarget } from "./target";

describe("runTarget", () => {
  it("names a Repo X-ray run by owner/repo, not the GitHub host", () => {
    expect(runTarget({ url: "https://github.com/LiamSDD/claude-ledger" })).toBe(
      "LiamSDD/claude-ledger",
    );
  });

  it("keeps owner/repo when the URL pins a branch", () => {
    expect(runTarget({ url: "https://github.com/sindresorhus/ky/tree/main" })).toBe(
      "sindresorhus/ky",
    );
  });

  it("names a ship run from its repoUrl", () => {
    expect(runTarget({ repoUrl: "https://github.com/a/b.git" })).toBe("a/b");
  });

  it("uses the hostname for company URLs", () => {
    expect(runTarget({ url: "https://www.plausible.io/about" })).toBe("plausible.io");
  });

  it("does not treat a GitHub profile page as a repository", () => {
    expect(repoTarget("https://github.com/LiamSDD")).toBeNull();
    expect(runTarget({ url: "https://github.com/LiamSDD" })).toBe("github.com");
  });
});

describe("runName", () => {
  const projects = new Map([["5d0c3f0e-1c1a-4b5e-9a39-0b7a7d1d2c11", "Bakery site"]]);
  const agents = new Map([["9f1c1d8e-4b5a-4c2e-8d7f-1a2b3c4d5e6f", "Bakery desk"]]);

  it("names a Studio change by its project and its request", () => {
    expect(
      runName(
        "studio",
        {
          mode: "change",
          projectId: "5d0c3f0e-1c1a-4b5e-9a39-0b7a7d1d2c11",
          parentVersionId: "1d0c3f0e-1c1a-4b5e-9a39-0b7a7d1d2c11",
          request: "Add a contact form under the hero",
        },
        { projects, agents },
      ),
    ).toEqual({ title: "Bakery site", detail: "Add a contact form under the hero" });
  });

  it("says what a restore did when there is no request text", () => {
    expect(
      runName(
        "studio",
        {
          mode: "change",
          projectId: "5d0c3f0e-1c1a-4b5e-9a39-0b7a7d1d2c11",
          parentVersionId: "1d0c3f0e-1c1a-4b5e-9a39-0b7a7d1d2c11",
          restoreVersionId: "2d0c3f0e-1c1a-4b5e-9a39-0b7a7d1d2c11",
        },
        { projects, agents },
      ),
    ).toEqual({ title: "Bakery site", detail: "Restore an earlier version" });
  });

  it("falls back to the request when the project is gone", () => {
    expect(
      runName("studio-code", { mode: "create", projectId: "x", brief: "A todo app with tags" }),
    ).toEqual({ title: "A todo app with tags", detail: null });
  });

  it("names an agent run by the agent and the first words of the message", () => {
    expect(
      runName(
        "custom-agent",
        { agentId: "9f1c1d8e-4b5a-4c2e-8d7f-1a2b3c4d5e6f", message: "Are you open on Sunday?" },
        { projects, agents },
      ),
    ).toEqual({ title: "Bakery desk", detail: "Are you open on Sunday?" });
  });

  it("keeps the site name for missions", () => {
    expect(runName("company-xray", { url: "https://www.plausible.io/" })).toEqual({
      title: "plausible.io",
      detail: null,
    });
  });
});
