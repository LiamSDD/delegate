import { codeFile, codeSourceHash } from "@delegate/studio/node";
import { describe, expect, it } from "vitest";

import { studioCodeLessons } from "./studio-code-lessons";

const SECRET_CODE = "const apiKey = 'sk-live-should-never-appear';";

const unit = (path: string, source: "model" | "default") => ({
  type: "studio.code.unit.settled",
  payload: {
    unitId: "d".repeat(64),
    step: "write",
    path,
    action: "write",
    content: SECRET_CODE,
    sha256: codeFile(path, SECRET_CODE).sha256,
    source,
    attempts: 2,
    modelsTried: 2,
    failures: ["schema"],
  },
});

const report = (round: number, code: string | null, cpu: number) => ({
  type: "studio.sandbox.reported",
  payload: {
    jobId: "job-1",
    sourceHash: codeSourceHash([codeFile("src/App.tsx", "x")]),
    templateId: "vite-react",
    templateVersion: "1.0.0",
    round,
    status: code === null ? "passed" : "failed",
    refusal: null,
    steps: [
      {
        step: "typecheck",
        exitCode: code === null ? 0 : 2,
        durationMs: 1000,
        timedOut: false,
        outputTail: SECRET_CODE,
        diagnostics:
          code === null
            ? []
            : [
                {
                  source: "typescript",
                  path: "src/App.tsx",
                  line: 1,
                  column: 1,
                  code,
                  message: SECRET_CODE,
                },
              ],
      },
    ],
    cpuMsCharged: cpu,
    preview: null,
  },
});

describe("studio-code lessons", () => {
  it("keys lessons by template and records diagnostic codes, defaults, fix yield and CPU, never code", () => {
    const lessons = studioCodeLessons({
      runId: "run-1",
      at: "2026-11-26T10:00:00.000Z",
      events: [
        unit("src/App.tsx", "model"),
        unit("src/list.test.ts", "default"),
        report(0, "TS2304", 50_000),
        report(1, null, 20_000),
        {
          type: "studio.code.version.committed",
          payload: {
            projectId: "11111111-1111-4111-8111-111111111111",
            versionId: "22222222-2222-4222-8222-222222222222",
            number: 1,
            parentVersionId: null,
            templateId: "vite-react",
            templateVersion: "1.0.0",
            sourceHash: "e".repeat(64),
            status: "verified",
            buildHash: null,
            files: { total: 2, template: 0, model: 1, default: 1, user: 0 },
          },
        },
      ],
    });
    expect(lessons?.key).toBe("studio-code:vite-react");
    expect(lessons?.success).toBe(1);
    const keys = lessons?.lessons.map((entry) => entry.key) ?? [];
    expect(keys).toEqual(
      expect.arrayContaining([
        "sandbox:diagnostic:ts2304",
        "fallback:default:test",
        "sandbox:fix_yield:1",
        "sandbox:cpu_per_job:vite-react",
      ]),
    );
    const text = JSON.stringify(lessons);
    expect(text).not.toContain("sk-live");
    expect(text).not.toContain("src/App.tsx");
    expect(text).toContain("70 s");
  });

  it("records a run that ended before any sandbox job, and nothing without a template", () => {
    const failed = studioCodeLessons({
      runId: "run-2",
      at: "2026-11-26T10:00:00.000Z",
      templateId: "vite-react",
      events: [
        { type: "run.failed", payload: { error: { code: "sandbox_guest_day", message: "x" } } },
      ],
    });
    expect(failed?.lessons.map((entry) => entry.key)).toEqual(["failure:no_sandbox_job"]);
    expect(
      studioCodeLessons({ runId: "run-3", at: "2026-11-26T10:00:00.000Z", events: [] }),
    ).toBeNull();
  });
});
