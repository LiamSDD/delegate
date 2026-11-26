import { describe, expect, it } from "vitest";

import { scanCss } from "./output";

describe("scanCss executable properties", () => {
  it.each([
    "html { scroll-behavior: smooth; }",
    "@media (prefers-reduced-motion: reduce) { html { scroll-behavior: auto; } }",
    "body{overscroll-behavior:contain}",
    ".x { overscroll-behavior-x: none; overscroll-behavior-block: auto; }",
    ".x { transition-behavior: allow-discrete; }",
  ])("does not flag the standard property in %s", (css) => {
    expect(scanCss(css).executable).toEqual([]);
  });

  it.each([
    ["a { behavior: url(x.htc); }", "behavior:"],
    ["a{behaviour :url(x.htc)}", "behaviour :"],
    ["a { -ms-behavior: url(x.htc); }", "-ms-behavior:"],
    ["a { BEHAVIOR: url(x.htc); }", "BEHAVIOR:"],
    ["a { x\\62 ehavior: url(x.htc); }", "xbehavior:"],
    ["a { width: expression(alert(1)); }", "expression("],
    ["a { -moz-binding: url(x.xml#x); }", "-moz-binding:"],
  ])("flags %s", (css, found) => {
    expect(scanCss(css).executable).toEqual([found]);
  });
});
