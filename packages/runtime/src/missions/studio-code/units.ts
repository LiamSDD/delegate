import {
  CODE_LIMITS,
  CODE_LIMITS_BYOK,
  CodePlanSchema,
  CodeUnitResultSchema,
  canonicalJson,
  isWritableCodePath,
  type CodeFile,
  type CodeFileSource,
  type CodeLimits,
  type CodePlan,
  type CodeStepId,
  type CodeTemplateManifest,
  type CodeUnitResult,
  type Diagnostic,
  type PlannedDataTable,
  PlannedDataTableSchema,
  PROJECT_DATA_LIMITS,
} from "@delegate/studio";
import { codeFile, sha256Hex } from "@delegate/studio/node";
import { z } from "zod";

import { checkCodeSource, type SourceContext } from "../../studio-code/guards";

export type SourcedFile = CodeFile & { source: CodeFileSource };

export function unitId(input: {
  step: CodeStepId;
  path: string;
  inputHash: string;
  prompt: string;
  round: number;
}): string {
  return sha256Hex(canonicalJson(input));
}

export function fileAnswerSchema(
  manifest: CodeTemplateManifest,
  path: string,
  limits: Pick<CodeLimits, "fileBytes"> = CODE_LIMITS,
  context: SourceContext = {},
) {
  return z
    .object({ path: z.string(), content: z.string().max(limits.fileBytes) })
    .superRefine((answer, ctx) => {
      if (answer.path !== path)
        ctx.addIssue({
          code: "custom",
          path: ["path"],
          message: `must be exactly ${path}; this call writes only that file`,
        });
      if (answer.content.trim() === "")
        ctx.addIssue({ code: "custom", path: ["content"], message: "must not be empty" });
      for (const issue of checkCodeSource(manifest, answer.path, answer.content, limits, context))
        ctx.addIssue({ code: "custom", path: ["content"], message: issue });
    });
}

function pascal(name: string): string {
  const words = name
    .replace(/\.[^.]+$/, "")
    .split(/[^A-Za-z0-9]+/)
    .filter((word) => word !== "");
  const joined = words.map((word) => word.charAt(0).toUpperCase() + word.slice(1)).join("");
  return /^[A-Z]/.test(joined) ? joined : `Component${joined}`;
}

export function defaultContent(path: string, template: readonly CodeFile[]): string {
  const existing = template.find((file) => file.path === path);
  if (existing !== undefined) return existing.content;
  const name = path.split("/").at(-1) ?? path;
  if (/\.test\.tsx?$/.test(path))
    return `import { describe, it } from "vitest";\n\ndescribe("${name}", () => {\n  it.skip("was not written: no model answered, so code left this test as a stub", () => {});\n});\n`;
  if (path.endsWith(".tsx")) return `export function ${pascal(name)}() {\n  return null;\n}\n`;
  if (path.endsWith(".ts")) return "export {};\n";
  if (path.endsWith(".css")) return "/* Default stylesheet written by code. */\n";
  if (path.endsWith(".json")) return "{}\n";
  return `# ${name}\n`;
}

export function stubbedPaths(files: readonly Pick<SourcedFile, "path" | "source">[]): string[] {
  return files.filter((file) => file.source === "default").map((file) => file.path);
}

export function versionStatus(input: {
  passed: boolean;
  builtBefore: boolean;
  stubs: number;
}): "verified" | "partial" | "failed" {
  if (input.passed) return input.stubs === 0 ? "verified" : "partial";
  return input.builtBefore ? "partial" : "failed";
}

export function settledUnit(input: {
  id: string;
  step: CodeStepId;
  path: string;
  content: string;
  source: CodeFileSource;
  attempts: number;
  modelsTried: number;
  failures: readonly string[];
}): CodeUnitResult {
  return CodeUnitResultSchema.parse({
    unitId: input.id,
    step: input.step,
    path: input.path,
    action: "write",
    content: input.content,
    sha256: sha256Hex(input.content),
    source: input.source,
    attempts: Math.min(8, input.attempts),
    modelsTried: Math.min(4, input.modelsTried),
    failures: input.failures.slice(0, 8).map((failure) => failure.slice(0, 200)),
  });
}

export function priorUnits(
  events: readonly { type: string; payload: unknown }[] | undefined,
): Map<string, CodeUnitResult> {
  const units = new Map<string, CodeUnitResult>();
  for (const event of events ?? []) {
    if (event.type !== "studio.code.unit.settled") continue;
    const parsed = CodeUnitResultSchema.safeParse(event.payload);
    if (parsed.success && !units.has(parsed.data.unitId))
      units.set(parsed.data.unitId, parsed.data);
  }
  return units;
}

export const PlannerAnswerSchema = z.object({
  templateId: z.string().max(40).optional(),
  files: z
    .array(z.object({ path: z.string().max(200), purpose: z.string().max(400) }))
    .min(1)
    .max(CODE_LIMITS_BYOK.files + 20),
  unsupported: z.array(z.string().max(400)).max(20).default([]),
  tables: z.array(z.unknown()).max(12).default([]),
});
export type PlannerAnswer = z.infer<typeof PlannerAnswerSchema>;

export function sanitiseTables(
  proposed: readonly unknown[],
  existing: readonly string[] = [],
): { tables: PlannedDataTable[]; dropped: number } {
  const tables: PlannedDataTable[] = [];
  let dropped = 0;
  for (const entry of proposed) {
    const parsed = PlannedDataTableSchema.safeParse(entry);
    if (
      !parsed.success ||
      tables.some((table) => table.name === parsed.data.name) ||
      tables.length >= PROJECT_DATA_LIMITS.tables
    ) {
      dropped += 1;
      continue;
    }
    tables.push(parsed.data);
  }
  const names = new Set([...existing, ...tables.map((table) => table.name)]);
  return {
    tables: tables.map((table) => ({
      ...table,
      columns: table.columns.filter(
        (column) => column.type !== "reference" || names.has(column.references ?? ""),
      ),
    })),
    dropped,
  };
}

export function sanitisePlan(input: {
  manifest: CodeTemplateManifest;
  proposed: PlannerAnswer | null;
  base: readonly SourcedFile[];
  maxFiles: number;
  fallback: CodePlan["files"];
}): { plan: CodePlan; dropped: string[] } {
  const dropped: string[] = [];
  const basePaths = new Set(input.base.map((file) => file.path));
  const seen = new Set<string>();
  const files: CodePlan["files"] = [];
  let total = basePaths.size;
  for (const entry of input.proposed?.files ?? input.fallback) {
    if (seen.has(entry.path)) continue;
    seen.add(entry.path);
    if (!isWritableCodePath(input.manifest, entry.path)) {
      dropped.push(entry.path);
      continue;
    }
    if (!basePaths.has(entry.path)) {
      if (total >= input.maxFiles) {
        dropped.push(entry.path);
        continue;
      }
      total += 1;
    }
    const purpose = entry.purpose.trim().slice(0, 200);
    files.push({ path: entry.path, purpose: purpose.length >= 3 ? purpose : "Part of the plan" });
  }
  const unsupported = (input.proposed?.unsupported ?? [])
    .map((item) => item.trim().slice(0, 200))
    .filter((item) => item.length >= 3);
  const plan = CodePlanSchema.parse({
    templateId: input.manifest.id,
    stack: [],
    files: files.length > 0 ? files : input.fallback,
    unsupported: unsupported.slice(0, 12),
  });
  return { plan, dropped };
}

const WRITE_ORDER = (path: string): number => {
  if (/\.test\.tsx?$/.test(path)) return 4;
  if (path.endsWith(".css")) return 5;
  if (/(?:^|\/)main\.tsx$/.test(path) || /(?:^|\/)layout\.tsx$/.test(path)) return 6;
  if (/(?:^|\/)App\.tsx$/.test(path) || /(?:^|\/)page\.tsx$/.test(path)) return 3;
  if (path.endsWith(".tsx")) return 2;
  return 1;
};

export function writeOrder(plan: CodePlan): CodePlan["files"] {
  return [...plan.files].sort((a, b) => WRITE_ORDER(a.path) - WRITE_ORDER(b.path));
}

export function relatedFiles(
  files: ReadonlyMap<string, SourcedFile>,
  path: string,
  maxChars: number,
): { path: string; content: string }[] {
  const out: { path: string; content: string }[] = [];
  let used = 0;
  for (const file of files.values()) {
    if (file.path === path || file.path.endsWith(".css")) continue;
    const content =
      file.content.length > 4_000 ? `${file.content.slice(0, 4_000)}\n/* … */` : file.content;
    if (used + content.length > maxChars) continue;
    used += content.length;
    out.push({ path: file.path, content });
  }
  return out;
}

export function filesNamedBy(
  diagnostics: readonly Diagnostic[],
  manifest: CodeTemplateManifest,
  files: ReadonlyMap<string, SourcedFile>,
): Map<string, Diagnostic[]> {
  const named = new Map<string, Diagnostic[]>();
  for (const diagnostic of diagnostics.slice(0, CODE_LIMITS.diagnosticsPerRound)) {
    const path = diagnostic.path;
    if (path === null || !files.has(path) || !isWritableCodePath(manifest, path)) continue;
    named.set(path, [...(named.get(path) ?? []), diagnostic]);
  }
  return named;
}

export function asCodeFile(path: string, content: string, source: CodeFileSource): SourcedFile {
  return { ...codeFile(path, content), source };
}
