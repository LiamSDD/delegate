import { type BrowserProbe, type CheckResult } from "@delegate/studio";

import { makeResult, plural, quote } from "../checker/results";

const REPORTED = "Reported by your own browser";

export function browserResults(probe: BrowserProbe): CheckResult[] {
  const width = `${String(probe.width)} px`;
  const results: CheckResult[] = [
    makeResult(
      "browser.console-errors",
      "No script errors in your browser",
      probe.consoleErrors === 0
        ? { status: "pass", evidence: `${REPORTED} at ${width}: no console errors.`, measured: 0 }
        : {
            status: "warn",
            evidence: `${REPORTED} at ${width}: ${plural(probe.consoleErrors, "console error")}. Shown for information; it does not affect publishing.`,
            measured: probe.consoleErrors,
          },
      "browser",
    ),
    makeResult(
      "browser.overflow",
      "Nothing spills off the screen",
      probe.overflowing
        ? {
            status: "warn",
            evidence: `${REPORTED}: at ${width} something is wider than the screen and scrolls sideways.`,
            measured: probe.width,
          }
        : {
            status: "pass",
            evidence: `${REPORTED}: at ${width} the page fits the screen.`,
            measured: probe.width,
          },
      "browser",
    ),
  ];
  if (probe.interactions.length === 0)
    results.push(
      makeResult(
        "browser.interactions",
        "Buttons and forms respond",
        { status: "skipped", evidence: `${REPORTED}: no interactive blocks were tried.` },
        "browser",
      ),
    );
  else {
    const failed = probe.interactions.filter((interaction) => !interaction.passed);
    if (failed.length === 0)
      results.push(
        makeResult(
          "browser.interactions",
          "Buttons and forms respond",
          {
            status: "pass",
            evidence: `${REPORTED}: ${plural(probe.interactions.length, "interaction")} tried and all responded.`,
            measured: probe.interactions.length,
          },
          "browser",
        ),
      );
    for (const interaction of failed.slice(0, 10))
      results.push(
        makeResult(
          "browser.interactions",
          "Buttons and forms respond",
          {
            status: "warn",
            evidence: `${REPORTED}: ${quote(interaction.name, 50)} did not respond. Shown for information; it does not affect publishing.`,
            blockId: interaction.blockId,
          },
          "browser",
        ),
      );
  }
  return results;
}
