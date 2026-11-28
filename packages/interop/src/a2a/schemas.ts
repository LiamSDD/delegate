import { z } from "zod";

export const A2A_PROTOCOL_VERSION = "1.0" as const;
export const A2A_LEGACY_VERSION = "0.3" as const;
export const A2A_SUPPORTED_VERSIONS = [A2A_PROTOCOL_VERSION, A2A_LEGACY_VERSION] as const;
export type A2aVersion = (typeof A2A_SUPPORTED_VERSIONS)[number];
export const A2A_VERSION_HEADER = "a2a-version" as const;
export const A2A_CONTENT_TYPE = "application/a2a+json" as const;

export const TASK_STATES = [
  "TASK_STATE_SUBMITTED",
  "TASK_STATE_WORKING",
  "TASK_STATE_INPUT_REQUIRED",
  "TASK_STATE_AUTH_REQUIRED",
  "TASK_STATE_COMPLETED",
  "TASK_STATE_FAILED",
  "TASK_STATE_CANCELED",
  "TASK_STATE_REJECTED",
] as const;
export type TaskState = (typeof TASK_STATES)[number];

export const TERMINAL_TASK_STATES: readonly TaskState[] = [
  "TASK_STATE_COMPLETED",
  "TASK_STATE_FAILED",
  "TASK_STATE_CANCELED",
  "TASK_STATE_REJECTED",
];
export const INTERRUPTED_TASK_STATES: readonly TaskState[] = [
  "TASK_STATE_INPUT_REQUIRED",
  "TASK_STATE_AUTH_REQUIRED",
];

export const LEGACY_TASK_STATES: Record<TaskState, string> = {
  TASK_STATE_SUBMITTED: "submitted",
  TASK_STATE_WORKING: "working",
  TASK_STATE_INPUT_REQUIRED: "input-required",
  TASK_STATE_AUTH_REQUIRED: "auth-required",
  TASK_STATE_COMPLETED: "completed",
  TASK_STATE_FAILED: "failed",
  TASK_STATE_CANCELED: "canceled",
  TASK_STATE_REJECTED: "rejected",
};

const PartInputSchema = z.looseObject({
  kind: z.string().optional(),
  text: z.string().optional(),
  data: z.unknown().optional(),
  url: z.string().optional(),
  raw: z.string().optional(),
  file: z.unknown().optional(),
  mediaType: z.string().optional(),
});

export const MessageInputSchema = z.looseObject({
  messageId: z.string().min(1).max(200),
  role: z.string(),
  parts: z.array(PartInputSchema).min(1).max(20),
  contextId: z.string().min(1).max(64).optional(),
  taskId: z.string().optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
});
export type MessageInput = z.infer<typeof MessageInputSchema>;

export const PushConfigInputSchema = z.looseObject({
  url: z.string().min(1).max(2_048),
  token: z.string().min(1).max(256).optional(),
  id: z.string().optional(),
});
export type PushConfigInput = z.infer<typeof PushConfigInputSchema>;

export const SendMessageParamsSchema = z.looseObject({
  message: MessageInputSchema,
  configuration: z
    .looseObject({
      acceptedOutputModes: z.array(z.string()).optional(),
      returnImmediately: z.boolean().optional(),
      blocking: z.boolean().optional(),
      historyLength: z.number().int().min(0).optional(),
      taskPushNotificationConfig: PushConfigInputSchema.optional(),
      pushNotificationConfig: PushConfigInputSchema.optional(),
    })
    .optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
});
export type SendMessageParams = z.infer<typeof SendMessageParamsSchema>;

export const TaskIdParamsSchema = z.looseObject({
  id: z.string().min(1).max(64),
  historyLength: z.number().int().min(0).optional(),
});

export const CreatePushConfigParamsSchema = z.looseObject({
  taskId: z.string().min(1).max(64),
  url: z.string().min(1).max(2_048).optional(),
  token: z.string().min(1).max(256).optional(),
  pushNotificationConfig: PushConfigInputSchema.optional(),
  config: PushConfigInputSchema.optional(),
});

export const PushConfigRefParamsSchema = z.looseObject({
  taskId: z.string().min(1).max(64).optional(),
  id: z.string().min(1).max(64).optional(),
  pushNotificationConfigId: z.string().min(1).max(64).optional(),
});

export const ListTasksParamsSchema = z.looseObject({
  contextId: z.string().max(64).optional(),
  pageSize: z.number().int().min(1).max(100).optional(),
});

const PartSchema = z.union([
  z.object({ text: z.string(), mediaType: z.string().optional() }),
  z.object({ data: z.unknown(), mediaType: z.string().optional() }),
]);

export const TaskStatusSchema = z.object({
  state: z.enum(TASK_STATES),
  message: z
    .object({
      messageId: z.string(),
      role: z.literal("ROLE_AGENT"),
      parts: z.array(PartSchema),
      taskId: z.string(),
      contextId: z.string(),
    })
    .optional(),
  timestamp: z.string(),
});

export const ArtifactSchema = z.object({
  artifactId: z.string(),
  name: z.string().optional(),
  parts: z.array(PartSchema).min(1),
});

export const TaskSchema = z.object({
  id: z.string(),
  contextId: z.string(),
  status: TaskStatusSchema,
  artifacts: z.array(ArtifactSchema).optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
});
export type A2aTask = z.infer<typeof TaskSchema>;
export type A2aTaskStatus = z.infer<typeof TaskStatusSchema>;
export type A2aArtifact = z.infer<typeof ArtifactSchema>;
export type A2aPart = z.infer<typeof PartSchema>;

export const AgentInterfaceSchema = z.object({
  url: z.url(),
  protocolBinding: z.enum(["JSONRPC", "GRPC", "HTTP+JSON"]),
  protocolVersion: z.string(),
});

export const AgentSkillSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  description: z.string().min(1),
  tags: z.array(z.string()),
  examples: z.array(z.string()).optional(),
  inputModes: z.array(z.string()).optional(),
  outputModes: z.array(z.string()).optional(),
});

export const AgentCardSchema = z.strictObject({
  name: z.string().min(1),
  description: z.string().min(1),
  supportedInterfaces: z.array(AgentInterfaceSchema).min(1),
  provider: z.object({ organization: z.string(), url: z.string() }).optional(),
  version: z.string().min(1),
  documentationUrl: z.string().optional(),
  capabilities: z.object({
    streaming: z.boolean().optional(),
    pushNotifications: z.boolean().optional(),
    extendedAgentCard: z.boolean().optional(),
  }),
  securitySchemes: z
    .record(
      z.string(),
      z.object({
        httpAuthSecurityScheme: z.object({
          scheme: z.string(),
          bearerFormat: z.string().optional(),
          description: z.string().optional(),
        }),
      }),
    )
    .optional(),
  securityRequirements: z
    .array(z.object({ schemes: z.record(z.string(), z.object({ list: z.array(z.string()) })) }))
    .optional(),
  defaultInputModes: z.array(z.string()).min(1),
  defaultOutputModes: z.array(z.string()).min(1),
  skills: z.array(AgentSkillSchema).min(1),
});
export type AgentCard = z.infer<typeof AgentCardSchema>;
