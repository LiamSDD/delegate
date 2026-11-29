import { codeFile, codeSourceHash } from "@delegate/studio/node";
import { describe, expect, it } from "vitest";

import { foldCodeRun, formatCpu, offersKit } from "./code-state";

const unit = (path: string, source: "model" | "default", step: "write" | "fix" = "write") => ({
  type: "studio.code.unit.settled",
  stepId: step,
  payload: {
    unitId: "a".repeat(64),
    step,
    path,
    action: "write",
    content: "export {};\n",
    sha256: codeFile(path, "export {};\n").sha256,
    source,
    attempts: 1,
    modelsTried: 1,
    failures: source === "default" ? ["no model wrote it"] : [],
  },
});

const report = (status: "passed" | "failed", cpu: number) => ({
  type: "studio.sandbox.reported",
  stepId: "verify",
  payload: {
    jobId: "job-1",
    sourceHash: codeSourceHash([codeFile("src/App.tsx", "x")]),
    templateId: "vite-react",
    templateVersion: "1.0.0",
    round: 0,
    status,
    refusal: null,
    steps: [
      {
        step: "typecheck",
        exitCode: status === "passed" ? 0 : 2,
        durationMs: 2000,
        timedOut: false,
        outputTail: "",
        diagnostics:
          status === "passed"
            ? []
            : [
                {
                  source: "typescript",
                  path: "src/App.tsx",
                  line: 3,
                  column: 1,
                  code: "TS2304",
                  message: "Cannot find name 'x'.",
                },
              ],
      },
    ],
    cpuMsCharged: cpu,
    preview: null,
  },
});

describe("code run view", () => {
  it("is rebuilt from the run's events: files with their source, jobs, diagnostics and CPU", () => {
    const view = foldCodeRun([
      { type: "step.started", stepId: "plan", payload: {} },
      { type: "step.completed", stepId: "plan", payload: {} },
      unit("src/App.tsx", "model"),
      unit("src/list.ts", "default"),
      report("failed", 60_000),
      { type: "step.started", stepId: "fix", payload: {} },
    ]);
    expect(view.steps).toMatchObject({ plan: "done", fix: "running", finalise: "waiting" });
    expect(view.files.map((file) => [file.path, file.source])).toEqual([
      ["src/App.tsx", "model"],
      ["src/list.ts", "default"],
    ]);
    expect(view.openDiagnostics[0]).toMatchObject({ path: "src/App.tsx", line: 3 });
    expect(view.cpuMsCharged).toBe(60_000);
    expect(view.finished).toBe(false);
  });

  it("clears diagnostics once a job passes and offers the kit when the run failed", () => {
    const passed = foldCodeRun([report("failed", 1000), report("passed", 1000)]);
    expect(passed.openDiagnostics).toEqual([]);
    expect(passed.cpuMsCharged).toBe(2000);
    const failed = foldCodeRun([
      {
        type: "run.failed",
        payload: {
          error: { code: "sandbox_guest_day", message: "Code builds are busy for today." },
        },
      },
    ]);
    expect(offersKit(failed)).toBe(true);
    expect(failed.failure?.code).toBe("sandbox_guest_day");
  });

  it("ignores payloads that do not parse rather than inventing state", () => {
    const view = foldCodeRun([{ type: "studio.sandbox.reported", payload: { status: "passed" } }]);
    expect(view.jobs).toEqual([]);
  });

  it("formats CPU time for people", () => {
    expect(formatCpu(42_000)).toBe("42 s");
    expect(formatCpu(20 * 60_000)).toBe("20 min");
    expect(formatCpu(239_600)).toBe("4 min");
    expect(formatCpu(61_400)).toBe("1 min 1 s");
    expect(formatCpu(90_000)).toBe("1 min 30 s");
  });
});
