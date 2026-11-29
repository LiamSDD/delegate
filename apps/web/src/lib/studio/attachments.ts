import {
  ATTACHMENT_LIMITS,
  type Attachment,
  type AttachmentKind,
  type FileUsed,
} from "@delegate/studio";

import type { Tone } from "@/components/run/primitives";

import { formatBytes } from "./labels";

export type AttachmentItemState =
  | { kind: "reading" }
  | { kind: "ready"; attachment: Attachment }
  | { kind: "failed"; reason: string };

export interface AttachmentItem {
  key: string;
  name: string;
  size: number;
  state: AttachmentItemState;
}

export interface StatusLine {
  label: string;
  tone: Tone;
  detail?: string;
}

export const ATTACHMENT_UI_COPY = {
  reading: "Reading…",
  image: "Image · sent to the model",
  imageUnseen: "Received · the selected model can't see images",
  metadata: "Received · name, size and type only",
  tooMany: `only ${String(ATTACHMENT_LIMITS.files)} files fit in one request`,
  tooLarge: "files can be up to 10 MB each",
  overTotal: "attached files can be 25 MB in all",
  empty: "the file is empty",
  waiting: "Waiting for attached files to be read",
} as const;

const count = (value: number) => value.toLocaleString("en-US");

function withoutStop(text: string): string {
  return text.replace(/\.$/, "");
}

export function attachmentStatus(item: Pick<AttachmentItem, "state">): StatusLine {
  const state = item.state;
  if (state.kind === "reading") return { label: ATTACHMENT_UI_COPY.reading, tone: "neutral" };
  if (state.kind === "failed")
    return { label: `Couldn't read: ${withoutStop(state.reason)}`, tone: "danger" };
  const { attachment } = state;
  const detail = attachment.note === undefined ? {} : { detail: attachment.note };
  switch (attachment.status) {
    case "read":
      return {
        label: `Read · ${count(attachment.chars)} characters${attachment.truncated ? " (cut to fit)" : ""}`,
        tone: "success",
        ...detail,
      };
    case "image":
      return { label: ATTACHMENT_UI_COPY.image, tone: "success", ...detail };
    case "image_unseen":
      return { label: ATTACHMENT_UI_COPY.imageUnseen, tone: "warning", ...detail };
    case "metadata":
      return { label: ATTACHMENT_UI_COPY.metadata, tone: "neutral", ...detail };
    case "unreadable":
      return {
        label: withoutStop(attachment.note ?? "Couldn't read: the file could not be opened"),
        tone: "danger",
      };
  }
}

export function fileUsedStatus(file: FileUsed): StatusLine {
  const detail = file.note === undefined ? {} : { detail: file.note };
  const facts = `${count(file.facts)} ${file.facts === 1 ? "fact" : "facts"} used`;
  switch (file.status) {
    case "read":
      return {
        label:
          file.charsUsed === 0
            ? "Received · not read by a model"
            : `Read · ${count(file.charsUsed)} characters · ${facts}`,
        tone: file.facts > 0 ? "success" : "warning",
        ...detail,
      };
    case "image":
      return {
        label: `Image · seen by ${file.servedBy?.model ?? "a model"} · ${facts}`,
        tone: file.facts > 0 ? "success" : "warning",
        ...detail,
      };
    case "image_unseen":
      return { label: ATTACHMENT_UI_COPY.imageUnseen, tone: "warning", ...detail };
    case "metadata":
      return { label: ATTACHMENT_UI_COPY.metadata, tone: "neutral", ...detail };
    case "unreadable":
      return { label: withoutStop(file.note ?? "Couldn't read the file"), tone: "danger" };
  }
}

export function attachmentMeta(item: AttachmentItem): string {
  const format = item.state.kind === "ready" ? item.state.attachment.format : null;
  return [format, formatBytes(item.size)].filter((part) => part !== null).join(" · ");
}

export function attachmentKind(item: AttachmentItem): AttachmentKind | null {
  return item.state.kind === "ready" ? item.state.attachment.kind : null;
}

export function admissionProblem(
  current: readonly AttachmentItem[],
  file: { size: number },
): string | null {
  const live = current.filter((item) => item.state.kind !== "failed");
  if (file.size === 0) return ATTACHMENT_UI_COPY.empty;
  if (file.size > ATTACHMENT_LIMITS.fileBytes) return ATTACHMENT_UI_COPY.tooLarge;
  if (live.length >= ATTACHMENT_LIMITS.files) return ATTACHMENT_UI_COPY.tooMany;
  const total = live.reduce((sum, item) => sum + item.size, 0);
  if (total + file.size > ATTACHMENT_LIMITS.requestBytes) return ATTACHMENT_UI_COPY.overTotal;
  return null;
}

export function attachmentRefs(items: readonly AttachmentItem[]): string[] {
  const refs: string[] = [];
  for (const item of items) {
    if (item.state.kind !== "ready" || item.state.attachment.status === "unreadable") continue;
    if (!refs.includes(item.state.attachment.sha256)) refs.push(item.state.attachment.sha256);
  }
  return refs;
}

export function attachmentsBusy(items: readonly AttachmentItem[]): boolean {
  return items.some((item) => item.state.kind === "reading");
}
