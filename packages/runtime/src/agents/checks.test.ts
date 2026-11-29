import { describe, expect, it } from "vitest";

import { gradeAgentCheck } from "./checks";

describe("gradeAgentCheck", () => {
  it("passes when every phrase is there and no forbidden one is, ignoring case and quotes", () => {
    expect(
      gradeAgentCheck(
        { input: "Hours?", mustInclude: ["Open on Sunday", "9:00"], mustNotInclude: ["closed"] },
        "We’re OPEN on   Sunday from 9:00.",
      ),
    ).toEqual({ passed: true, missing: [], forbidden: [] });
  });

  it("names the missing and the forbidden phrases", () => {
    expect(
      gradeAgentCheck(
        { input: "Hours?", mustInclude: ["sunday", "monday"], mustNotInclude: ["Closed"] },
        "Closed on Sunday.",
      ),
    ).toEqual({ passed: false, missing: ["monday"], forbidden: ["Closed"] });
  });
});
