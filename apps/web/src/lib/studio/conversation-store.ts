import { StudioPlanSchema } from "@delegate/studio";
import { z } from "zod";

const PREFIX = "delegate-studio-conversation:";
const MAX_ENTRIES = 60;
const MAX_TEXT = 20_000;

export const StoredChatEntrySchema = z.strictObject({
  id: z.string().min(1).max(80),
  question: z.string().max(MAX_TEXT),
  answer: z.string().max(MAX_TEXT),
  state: z.enum(["done", "refused"]),
  servedBy: z.string().max(200).nullable(),
  skills: z.array(z.string().max(120)).max(20),
  stopped: z.boolean().optional(),
});

export const StoredPlanSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("idle") }),
  z.strictObject({
    kind: z.literal("ready"),
    request: z.string().max(MAX_TEXT),
    plan: StudioPlanSchema,
    servedBy: z.string().max(200),
    skills: z.array(z.string().max(120)).max(20),
  }),
  z.strictObject({
    kind: z.literal("failed"),
    request: z.string().max(MAX_TEXT),
    message: z.string().max(MAX_TEXT),
  }),
]);

const StoredConversationSchema = z.strictObject({
  v: z.literal(1),
  chat: z.array(StoredChatEntrySchema).max(MAX_ENTRIES),
  plan: StoredPlanSchema,
});

export type StoredChatEntry = z.infer<typeof StoredChatEntrySchema>;
export type StoredPlan = z.infer<typeof StoredPlanSchema>;
export type StoredConversation = z.infer<typeof StoredConversationSchema>;

export const EMPTY_CONVERSATION: StoredConversation = { v: 1, chat: [], plan: { kind: "idle" } };

export function conversationKey(projectId: string | null): string {
  return `${PREFIX}${projectId ?? "home"}`;
}

export function readConversation(projectId: string | null): StoredConversation {
  try {
    const raw = window.localStorage.getItem(conversationKey(projectId));
    if (raw === null) return EMPTY_CONVERSATION;
    const parsed = StoredConversationSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : EMPTY_CONVERSATION;
  } catch {
    return EMPTY_CONVERSATION;
  }
}

export function writeConversation(
  projectId: string | null,
  change: (current: StoredConversation) => StoredConversation,
): void {
  try {
    const next = change(readConversation(projectId));
    const trimmed: StoredConversation = { ...next, chat: next.chat.slice(-MAX_ENTRIES) };
    window.localStorage.setItem(conversationKey(projectId), JSON.stringify(trimmed));
  } catch {
    return;
  }
}
