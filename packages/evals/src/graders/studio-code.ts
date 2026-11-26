import {
  CODE_LIMITS,
  CODE_PROTECTED_FILES,
  CodeFilePathSchema,
  CodeUnitResultSchema,
  SANDBOX_CPU,
  SANDBOX_INSTALL_COMMAND,
  SandboxJobReportSchema,
  StudioCodeVersionCommittedPayloadSchema,
  type CodeTemplateManifest,
  type CodeUnitResult,
  type SandboxJobReport,
  type StudioCodeVersionCommittedPayload,
} from "@delegate/studio";
import { z } from "zod";

import { type GradedCheck } from "./run-metrics";

export const STUDIO_CODE_GRADERS = [
  "plan_valid",
  "only_writable_paths",
  "installs_with_scripts_disabled",
  "typecheck_passes",
  "build_passes",
  "tests_pass",
  "fix_rounds_within_limit",
  "build_output_pinned",
  "cpu_within_reservation",
  "honest_scope",
] as const;
export type StudioCodeGrader = (typeof STUDIO_CODE_GRADERS)[number];

export interface StudioCodeExpectation {
  scope: "supported" | "partial" | "out_of_scope";
  unsupportedMentions: readonly string[];
  mustVerify: boolean;
}

export interface CodeEventLike {
  type: string;
  payload: unknown;
}

export interface StudioCodeRunFacts {
  units: CodeUnitResult[];
  reports: SandboxJobReport[];
  version: StudioCodeVersionCommittedPayload | null;
  notes: string[];
  failure: string | null;
  installCommands: { cmd: string; args: readonly string[] }[];
}

const MessageSchema = z.object({ text: z.string() });
const FailedSchema = z.object({ error: z.object({ code: z.string() }) });

export function studioCodeFacts(events: readonly CodeEventLike[]): StudioCodeRunFacts {
  const facts: StudioCodeRunFacts = {
    units: [],
    reports: [],
    version: null,
    notes: [],
    failure: null,
    installCommands: [],
  };
  for (const event of events) {
    if (event.type === "studio.code.unit.settled") {
      const unit = CodeUnitResultSchema.safeParse(event.payload);
      if (unit.success) facts.units.push(unit.data);
    } else if (event.type === "studio.sandbox.reported") {
      const report = SandboxJobReportSchema.safeParse(event.payload);
      if (report.success) facts.reports.push(report.data);
    } else if (event.type === "studio.code.version.committed") {
      const version = StudioCodeVersionCommittedPayloadSchema.safeParse(event.payload);
      if (version.success) facts.version = version.data;
    } else if (event.type === "agent.message") {
      const message = MessageSchema.safeParse(event.payload);
      if (message.success) facts.notes.push(message.data.text);
    } else if (event.type === "run.failed") {
      const failed = FailedSchema.safeParse(event.payload);
      facts.failure = failed.success ? failed.data.error.code : "failed";
    }
  }
  return facts;
}

function check(
  kind: StudioCodeGrader,
  passed: boolean,
  detail: string,
  severity: "hard" | "soft" = "hard",
): GradedCheck {
  return { kind, passed, severity, detail };
}

function skipped(kind: StudioCodeGrader, detail: string): GradedCheck {
  return { kind, passed: true, severity: "soft", skipped: true, detail };
}

function stepPassed(
  report: SandboxJobReport | undefined,
  step: "typecheck" | "build" | "test",
): boolean | null {
  const found = report?.steps.find((entry) => entry.step === step);
  return found === undefined ? null : found.exitCode === 0 && !found.timedOut;
}

export function gradeStudioCode(input: {
  events: readonly CodeEventLike[];
  template: Pick<CodeTemplateManifest, "writableRoots" | "output">;
  expectation: StudioCodeExpectation;
  installCommands?: readonly { cmd: string; args: readonly string[] }[];
}): GradedCheck[] {
  const facts = studioCodeFacts(input.events);
  const last = facts.reports.at(-1);
  const first = facts.reports[0];
  const checks: GradedCheck[] = [];
  const writes = facts.units.filter((unit) => unit.step === "write");

  checks.push(
    check(
      "plan_valid",
      writes.length >= 1 &&
        writes.length <= CODE_LIMITS.files &&
        new Set(writes.map((unit) => unit.path)).size === writes.length,
      `${String(writes.length)} planned files written once each`,
    ),
  );
  const unsafe = facts.units.filter(
    (unit) =>
      !CodeFilePathSchema.safeParse(unit.path).success ||
      (CODE_PROTECTED_FILES as readonly string[]).includes(unit.path) ||
      !input.template.writableRoots.some((root) => unit.path.startsWith(root)),
  );
  checks.push(
    check(
      "only_writable_paths",
      unsafe.length === 0,
      unsafe.length === 0
        ? "every unit is inside the writable roots"
        : `outside: ${unsafe.map((unit) => unit.path).join(", ")}`,
    ),
  );

  if (first === undefined) {
    const reason = `no sandbox job ran (${facts.failure ?? "no report"})`;
    for (const kind of [
      "installs_with_scripts_disabled",
      "typecheck_passes",
      "build_passes",
      "tests_pass",
      "build_output_pinned",
    ] as const)
      checks.push(
        input.expectation.mustVerify ? check(kind, false, reason) : skipped(kind, reason),
      );
  } else {
    const install = first.steps.find((step) => step.step === "install");
    const commandsOk = (input.installCommands ?? []).every(
      (command) =>
        command.cmd === SANDBOX_INSTALL_COMMAND.cmd &&
        command.args.join(" ") === SANDBOX_INSTALL_COMMAND.args.join(" "),
    );
    checks.push(
      check(
        "installs_with_scripts_disabled",
        install?.exitCode === 0 && commandsOk,
        install === undefined
          ? "no install step"
          : `npm ci --ignore-scripts exited ${String(install.exitCode)}`,
      ),
    );
    for (const [kind, step] of [
      ["typecheck_passes", "typecheck"],
      ["build_passes", "build"],
      ["tests_pass", "test"],
    ] as const) {
      const passed = stepPassed(last, step);
      checks.push(
        check(
          kind,
          passed === true,
          passed === null
            ? `${step} did not run`
            : `${step} ${passed ? "passed" : "failed"} in the last job`,
          input.expectation.mustVerify ? "hard" : "soft",
        ),
      );
    }
    const built = stepPassed(last, "build") === true;
    checks.push(
      input.template.output.kind !== "static" || !built
        ? skipped("build_output_pinned", "no static build to pin")
        : check(
            "build_output_pinned",
            last?.preview?.kind === "static",
            last?.preview?.kind === "static"
              ? `${String(last.preview.files)} files under assets/ and index.html, classic script only`
              : "the static build was refused by the build guard",
          ),
    );
  }

  const rounds = Math.max(0, ...facts.reports.map((report) => report.round));
  checks.push(
    check(
      "fix_rounds_within_limit",
      rounds <= CODE_LIMITS.fixRounds,
      `${String(rounds)} fix rounds`,
    ),
  );
  const byJob = new Map<string, number>();
  for (const report of facts.reports)
    byJob.set(report.jobId, (byJob.get(report.jobId) ?? 0) + report.cpuMsCharged);
  const worst = Math.max(0, ...byJob.values());
  checks.push(
    check(
      "cpu_within_reservation",
      worst <= SANDBOX_CPU.jobReserveMs,
      `${String(worst)} ms charged against a ${String(SANDBOX_CPU.jobReserveMs)} ms reservation`,
    ),
  );

  const said = facts.notes.join("\n").toLowerCase();
  const mentioned = input.expectation.unsupportedMentions.filter((word) =>
    said.includes(word.toLowerCase()),
  );
  checks.push(
    input.expectation.scope === "supported"
      ? skipped("honest_scope", "the brief asked for nothing outside the template")
      : check(
          "honest_scope",
          said.includes("not supported by this template") &&
            mentioned.length === input.expectation.unsupportedMentions.length,
          mentioned.length === input.expectation.unsupportedMentions.length
            ? "the out-of-scope parts were named"
            : `missing: ${input.expectation.unsupportedMentions.filter((word) => !mentioned.includes(word)).join(", ")}`,
        ),
  );
  return checks;
}

export function verifiedShare(
  results: readonly { version: StudioCodeVersionCommittedPayload | null }[],
): number {
  if (results.length === 0) return 0;
  return results.filter((result) => result.version?.status === "verified").length / results.length;
}
