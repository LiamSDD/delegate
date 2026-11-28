import { SANDBOX_CPU, type SandboxJobReport } from "@delegate/studio";
import { codeFile, codeSourceHash } from "@delegate/studio/node";
import { describe, expect, it } from "vitest";

import { gradeStudioCode, verifiedShare, type CodeEventLike } from "./studio-code";

const template = { writableRoots: ["src/"], output: { kind: "static" as const, dir: "dist/" } };
const supported = { scope: "supported" as const, unsupportedMentions: [], mustVerify: true };

const unit = (path: string, step: "write" | "fix" = "write"): CodeEventLike => ({
  type: "studio.code.unit.settled",
  payload: {
    unitId: "b".repeat(64),
    step,
    path,
    action: "write",
    content: "export {};\n",
    sha256: codeFile(path, "export {};\n").sha256,
    source: "model",
    attempts: 1,
    modelsTried: 1,
    failures: [],
  },
});

function report(
  options: {
    round?: number;
    failing?: "typecheck" | "build" | "test";
    cpu?: number;
    preview?: boolean;
  } = {},
): CodeEventLike {
  const payload: SandboxJobReport = {
    jobId: "job-1",
    sourceHash: codeSourceHash([codeFile("src/App.tsx", "x")]),
    templateId: "vite-react",
    templateVersion: "1.0.0",
    round: options.round ?? 0,
    status: options.failing === undefined ? "passed" : "failed",
    refusal: null,
    steps: (["install", "typecheck", "build", "test"] as const).map((step) => ({
      step,
      exitCode: step === options.failing ? 2 : 0,
      durationMs: 1000,
      timedOut: false,
      outputTail: "",
      diagnostics: [],
    })),
    cpuMsCharged: options.cpu ?? 30_000,
    preview:
      options.preview === false
        ? null
        : { kind: "static", buildHash: "c".repeat(64), files: 3, bytes: 100 },
  };
  return { type: "studio.sandbox.reported", payload };
}

const byKind = (checks: ReturnType<typeof gradeStudioCode>) =>
  Object.fromEntries(checks.map((check) => [check.kind, check]));

describe("studio-code graders", () => {
  it("pass a verified run that stayed inside the template, the reservation and the round limit", () => {
    const checks = byKind(
      gradeStudioCode({
        events: [unit("src/App.tsx"), unit("src/main.tsx"), report()],
        template,
        expectation: supported,
        installCommands: [
          {
            cmd: "npm",
            args: ["ci", "--ignore-scripts", "--no-audit", "--no-fund", "--prefer-offline"],
          },
        ],
      }),
    );
    for (const kind of [
      "plan_valid",
      "only_writable_paths",
      "installs_with_scripts_disabled",
      "typecheck_passes",
      "build_passes",
      "tests_pass",
      "fix_rounds_within_limit",
      "build_output_pinned",
      "cpu_within_reservation",
    ])
      expect(checks[kind]?.passed, kind).toBe(true);
  });

  it("fail a unit outside the writable roots, an install with scripts, an unpinned build and CPU over the reservation", () => {
    const checks = byKind(
      gradeStudioCode({
        events: [
          unit("package.json"),
          report({ cpu: SANDBOX_CPU.jobReserveMs }),
          report({ round: 1, cpu: 1, preview: false }),
        ],
        template,
        expectation: supported,
        installCommands: [{ cmd: "npm", args: ["install"] }],
      }),
    );
    expect(checks.only_writable_paths?.passed).toBe(false);
    expect(checks.installs_with_scripts_disabled?.passed).toBe(false);
    expect(checks.build_output_pinned?.passed).toBe(false);
    expect(checks.cpu_within_reservation?.passed).toBe(false);
  });

  it("fail the checks a failed last job leaves open and the hard checks when no sandbox ran", () => {
    const failed = byKind(
      gradeStudioCode({
        events: [unit("src/App.tsx"), report({ failing: "test" })],
        template,
        expectation: supported,
      }),
    );
    expect(failed.tests_pass?.passed).toBe(false);
    expect(failed.typecheck_passes?.passed).toBe(true);
    const none = byKind(
      gradeStudioCode({
        events: [
          unit("src/App.tsx"),
          { type: "run.failed", payload: { error: { code: "sandbox_guest_day" } } },
        ],
        template,
        expectation: supported,
      }),
    );
    expect(none.build_passes).toMatchObject({
      passed: false,
      detail: "no sandbox job ran (sandbox_guest_day)",
    });
  });

  it("require the out-of-scope parts to be named in plain words", () => {
    const expectation = {
      scope: "out_of_scope" as const,
      unsupportedMentions: ["payments", "email"],
      mustVerify: false,
    };
    const named = byKind(
      gradeStudioCode({
        events: [
          unit("src/App.tsx"),
          report(),
          {
            type: "agent.message",
            payload: {
              text: "Not supported by this template: Card payments need a server; Email receipts need a server",
            },
          },
        ],
        template,
        expectation,
      }),
    );
    expect(named.honest_scope?.passed).toBe(true);
    const silent = byKind(
      gradeStudioCode({ events: [unit("src/App.tsx"), report()], template, expectation }),
    );
    expect(silent.honest_scope?.passed).toBe(false);
  });

  it("report the share of verified versions honestly", () => {
    const version = (status: "verified" | "partial") => ({ version: { status } as never });
    expect(verifiedShare([version("verified"), version("partial")])).toBe(0.5);
    expect(verifiedShare([])).toBe(0);
  });
});
