import {
  CODE_PROTECTED_FILES,
  isWritableCodePath,
  type CodeFile,
  type CodeTemplateManifest,
  type SandboxJobReport,
} from "@delegate/studio";

export interface CodeBuildGrade {
  passed: boolean;
  reasons: string[];
}

const REQUIRED_CHECKS = ["typecheck", "build", "test"] as const;

export function gradeCodeBuild(
  report: SandboxJobReport,
  manifest: CodeTemplateManifest,
  files: readonly Pick<CodeFile, "path">[],
): CodeBuildGrade {
  const reasons: string[] = [];
  if (report.templateId !== manifest.id || report.templateVersion !== manifest.version)
    reasons.push(
      `the report is for ${report.templateId} ${report.templateVersion}, not ${manifest.id} ${manifest.version}`,
    );
  if (report.status !== "passed")
    reasons.push(
      `the job ended ${report.status}${report.refusal === null ? "" : ` (${report.refusal})`}`,
    );
  for (const name of REQUIRED_CHECKS) {
    const found = report.steps.find((entry) => entry.step === name);
    if (found === undefined) reasons.push(`${name} did not run`);
    else if (found.timedOut) reasons.push(`${name} timed out`);
    else if (found.exitCode !== 0) reasons.push(`${name} exited ${String(found.exitCode)}`);
  }
  const smoke = report.steps.find((entry) => entry.step === "smoke");
  if (manifest.smoke !== null && smoke === undefined) reasons.push("the smoke plan did not run");
  if (smoke !== undefined && (smoke.exitCode !== 0 || smoke.timedOut))
    reasons.push(manifest.smoke === null ? "the output check failed" : "the smoke plan failed");
  for (const file of files) {
    if ((CODE_PROTECTED_FILES as readonly string[]).includes(file.path))
      reasons.push(`${file.path} is a protected file`);
    else if (!isWritableCodePath(manifest, file.path))
      reasons.push(
        `${file.path} is outside the writable roots ${manifest.writableRoots.join(", ")}`,
      );
  }
  return { passed: reasons.length === 0, reasons };
}
