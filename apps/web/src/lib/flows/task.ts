import { z } from "zod";

import { FlowScheduleSchema } from "./schedule";

export const TASK_LIMITS = {
  titleChars: 120,
  instructionsChars: 4000,
  inputPairs: 20,
  inputText: 3000,
  outputDescriptionChars: 1000,
  outputFields: 20,
  messageChars: 8000,
  tasksPerAgent: 50,
} as const;

const FIELD_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,39}$/;

export const TaskInputsSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("none") }),
  z.strictObject({
    kind: z.literal("pairs"),
    pairs: z
      .array(
        z.strictObject({
          key: z.string().trim().min(1).max(64),
          value: z.string().max(2000),
        }),
      )
      .min(1)
      .max(TASK_LIMITS.inputPairs),
  }),
  z.strictObject({ kind: z.literal("text"), text: z.string().min(1).max(TASK_LIMITS.inputText) }),
]);
export type TaskInputs = z.infer<typeof TaskInputsSchema>;

export const OUTPUT_FIELD_TYPES = ["string", "number", "boolean", "list"] as const;

export const TaskOutputSchemaSchema = z.strictObject({
  fields: z
    .array(
      z.strictObject({
        name: z.string().regex(FIELD_NAME, "Use letters, digits and _."),
        type: z.enum(OUTPUT_FIELD_TYPES),
        description: z.string().max(300),
      }),
    )
    .min(1)
    .max(TASK_LIMITS.outputFields)
    .refine(
      (fields) => new Set(fields.map((field) => field.name)).size === fields.length,
      "Give each field its own name.",
    ),
});
export type TaskOutputSchema = z.infer<typeof TaskOutputSchemaSchema>;

export const TaskSpecSchema = z
  .strictObject({
    title: z.string().trim().min(1).max(TASK_LIMITS.titleChars),
    instructions: z.string().trim().min(1).max(TASK_LIMITS.instructionsChars),
    inputs: TaskInputsSchema,
    outputDescription: z.string().max(TASK_LIMITS.outputDescriptionChars),
    outputSchema: TaskOutputSchemaSchema.nullable(),
    schedule: FlowScheduleSchema.nullable(),
  })
  .superRefine((spec, context) => {
    if (taskMessage(spec).length > TASK_LIMITS.messageChars)
      context.addIssue({
        code: "custom",
        path: ["instructions"],
        message: `The task is too long to send to the agent; keep instructions and inputs under ${String(TASK_LIMITS.messageChars)} characters together.`,
      });
  });
export type TaskSpec = z.infer<typeof TaskSpecSchema>;

function inputsBlock(inputs: TaskInputs): string {
  if (inputs.kind === "none") return "";
  if (inputs.kind === "text") return `## Inputs\n\n${inputs.text}`;
  return `## Inputs\n\n${inputs.pairs.map((pair) => `- ${pair.key}: ${pair.value}`).join("\n")}`;
}

function schemaBlock(schema: TaskOutputSchema | null): string {
  if (schema === null) return "";
  const fields = schema.fields
    .map(
      (field) =>
        `- "${field.name}" (${field.type === "list" ? "list of strings" : field.type})${field.description === "" ? "" : `: ${field.description}`}`,
    )
    .join("\n");
  return `## Reply format\n\nReply with one JSON object and nothing else. It has these keys:\n${fields}`;
}

export function taskMessage(
  spec: Pick<TaskSpec, "title" | "instructions" | "inputs" | "outputDescription" | "outputSchema">,
  repair?: string,
): string {
  return [
    `# Task: ${spec.title}`,
    spec.instructions,
    inputsBlock(spec.inputs),
    spec.outputDescription.trim() === "" ? "" : `## Expected output\n\n${spec.outputDescription}`,
    schemaBlock(spec.outputSchema),
    repair === undefined
      ? ""
      : `## Your previous reply could not be used\n\n${repair}\nReply again with only the JSON object.`,
  ]
    .filter((part) => part !== "")
    .join("\n\n");
}

function fieldSchema(type: (typeof OUTPUT_FIELD_TYPES)[number]): z.ZodType {
  switch (type) {
    case "string":
      return z.string().max(20_000);
    case "number":
      return z.number().finite();
    case "boolean":
      return z.boolean();
    case "list":
      return z.array(z.string().max(2000)).max(200);
  }
}

export function outputValidator(schema: TaskOutputSchema): z.ZodType<Record<string, unknown>> {
  return z.object(
    Object.fromEntries(schema.fields.map((field) => [field.name, fieldSchema(field.type)])),
  );
}

function jsonCandidate(text: string): string | null {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(text)?.[1];
  const source = (fenced ?? text).trim();
  const start = source.indexOf("{");
  const end = source.lastIndexOf("}");
  return start === -1 || end <= start ? null : source.slice(start, end + 1);
}

export type StructuredOutcome =
  { ok: true; data: Record<string, unknown> } | { ok: false; problem: string };

export function parseStructuredOutput(text: string, schema: TaskOutputSchema): StructuredOutcome {
  const candidate = jsonCandidate(text);
  if (candidate === null) return { ok: false, problem: "The reply has no JSON object." };
  let value: unknown;
  try {
    value = JSON.parse(candidate);
  } catch {
    return { ok: false, problem: "The reply's JSON does not parse." };
  }
  const result = outputValidator(schema).safeParse(value);
  if (result.success) return { ok: true, data: result.data };
  return {
    ok: false,
    problem: result.error.issues
      .slice(0, 5)
      .map((issue) => `${issue.path.join(".") || "reply"}: ${issue.message}`)
      .join("; "),
  };
}

export const TASK_RUN_STATUSES = ["pending", "running", "done", "failed"] as const;
export type TaskRunStatus = (typeof TASK_RUN_STATUSES)[number];
export const TASK_RUN_ORIGINS = ["manual", "schedule", "workflow"] as const;
export type TaskRunOrigin = (typeof TASK_RUN_ORIGINS)[number];

export const TaskOutputValueSchema = z.strictObject({
  text: z.string().max(20_000),
  data: z.record(z.string(), z.unknown()).nullable(),
});
export type TaskOutputValue = z.infer<typeof TaskOutputValueSchema>;
