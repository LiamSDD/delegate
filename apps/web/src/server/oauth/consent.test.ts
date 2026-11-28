import { describe, expect, it } from "vitest";

import { scopeLines } from "./consent";
import { OAUTH_SCOPES } from "./metadata";

describe("consent copy", () => {
  it("says plainly which runs each scope can read and cancel", () => {
    expect(scopeLines(["agents:run"])).toEqual([
      "Send messages to the agents saved in this workspace, and read and cancel those agents' runs.",
    ]);
    expect(scopeLines(["missions:run"])).toEqual([
      "Start Delegate missions and Autopilot runs and decide their plans, and read and cancel every run in this workspace, with its results.",
    ]);
  });

  it("describes every scope the server can grant", () => {
    for (const scope of OAUTH_SCOPES) expect(scopeLines([scope])[0]).not.toBe(scope);
  });
});
