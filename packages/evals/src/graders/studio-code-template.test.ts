import { loadCodeTemplates } from "@delegate/runtime/server";
import { type SandboxJobReport, type SandboxStepReport } from "@delegate/studio";
import { describe, expect, it } from "vitest";

import { gradeCodeBuild } from "./studio-code-template";

const templates = loadCodeTemplates();

function manifest(id: "node-cli" | "vite-react") {
  const found = templates.get(id);
  if (found === null) throw new Error(`${id} missing`);
  return found;
}

const step = (name: SandboxStepReport["step"], exitCode: number | null = 0): SandboxStepReport => ({
  step: name,
  exitCode,
  durationMs: 1_000,
  timedOut: false,
  outputTail: "",
  diagnostics: [],
});

function report(
  id: "node-cli" | "vite-react",
  steps: SandboxStepReport[],
  overrides: Partial<SandboxJobReport> = {},
): SandboxJobReport {
  const template = manifest(id);
  return {
    jobId: "job",
    sourceHash: "a".repeat(64),
    templateId: template.id,
    templateVersion: template.version,
    round: 0,
    status: steps.every((entry) => entry.exitCode === 0 && !entry.timedOut) ? "passed" : "failed",
    refusal: null,
    steps,
    cpuMsCharged: 10_000,
    preview: null,
    ...overrides,
  };
}

const cliSteps = () => [
  step("install"),
  step("typecheck"),
  step("build"),
  step("test"),
  step("smoke"),
];
const cliFiles = [{ path: "src/commands.ts" }, { path: "tests/commands.test.ts" }];

describe("gradeCodeBuild", () => {
  it("passes a build whose checks and smoke plan all exit 0 inside the writable roots", () => {
    expect(gradeCodeBuild(report("node-cli", cliSteps()), manifest("node-cli"), cliFiles)).toEqual({
      passed: true,
      reasons: [],
    });
    const vite = report("vite-react", [
      step("install"),
      step("typecheck"),
      step("build"),
      step("test"),
    ]);
    expect(gradeCodeBuild(vite, manifest("vite-react"), [{ path: "src/App.tsx" }]).passed).toBe(
      true,
    );
  });

  it("fails when a check did not exit 0", () => {
    const steps = cliSteps().map((entry) =>
      entry.step === "typecheck" ? step("typecheck", 2) : entry,
    );
    const graded = gradeCodeBuild(report("node-cli", steps), manifest("node-cli"), cliFiles);
    expect(graded.passed).toBe(false);
    expect(graded.reasons).toContain("typecheck exited 2");
  });

  it("fails when a check did not run or timed out", () => {
    const missing = cliSteps().filter((entry) => entry.step !== "build");
    expect(
      gradeCodeBuild(report("node-cli", missing), manifest("node-cli"), cliFiles).reasons,
    ).toContain("build did not run");
    const timedOut = cliSteps().map((entry) =>
      entry.step === "test" ? { ...entry, exitCode: null, timedOut: true } : entry,
    );
    expect(
      gradeCodeBuild(report("node-cli", timedOut), manifest("node-cli"), cliFiles).reasons,
    ).toContain("test timed out");
  });

  it("fails a template with a smoke plan when the smoke step is missing or failed", () => {
    const without = cliSteps().filter((entry) => entry.step !== "smoke");
    expect(
      gradeCodeBuild(report("node-cli", without), manifest("node-cli"), cliFiles).reasons,
    ).toContain("the smoke plan did not run");
    const failed = cliSteps().map((entry) => (entry.step === "smoke" ? step("smoke", 1) : entry));
    expect(
      gradeCodeBuild(report("node-cli", failed), manifest("node-cli"), cliFiles).reasons,
    ).toContain("the smoke plan failed");
  });

  it("fails when a protected file changed or a file sits outside the writable roots", () => {
    const graded = gradeCodeBuild(report("node-cli", cliSteps()), manifest("node-cli"), [
      ...cliFiles,
      { path: "package.json" },
      { path: "cli.ts" },
    ]);
    expect(graded.reasons).toEqual(
      expect.arrayContaining([
        "package.json is a protected file",
        "cli.ts is outside the writable roots src/, tests/",
      ]),
    );
  });

  it("fails a report for another template or one that did not pass", () => {
    const other = report("vite-react", cliSteps());
    expect(gradeCodeBuild(other, manifest("node-cli"), cliFiles).reasons).toContain(
      "the report is for vite-react 1.0.0, not node-cli 1.0.0",
    );
    const refused = report("node-cli", [], { status: "refused", refusal: "quota" });
    expect(gradeCodeBuild(refused, manifest("node-cli"), cliFiles).reasons).toContain(
      "the job ended refused (quota)",
    );
  });
});
