import {
  ATTACHMENT_LIMITS,
  StudioAttachmentsReadPayloadSchema,
  type AttachmentFact,
  type AttachmentImageStore,
  type FileUsed,
  type StudioAttachmentInput,
  type StudioAttachmentsReadPayload,
} from "@delegate/studio";
import { z } from "zod";

import { BudgetExceededError } from "../budget";
import { RunAbortedError, type RunContext } from "../agent/context";
import { ModelStreamError } from "../agent/model-call";
import { StructuredOutputError, callStructured } from "../agent/structured";
import { loadProviderCatalog } from "../providers/catalog";
import { NoModelAvailableError } from "../router";
import {
  detectInjection,
  readUntrusted,
  type QuarantineSource,
  type QuarantineTask,
} from "./reader";

export const ATTACHMENT_READ_COPY = {
  noReader: "No model was free to read this file, so nothing from it reached the build.",
  noFacts: "The reader found nothing in this file that a website could use.",
  imageMissing: "The image was no longer stored when this run read it.",
  tooManyImages: "Only the first 4 images of a request are shown to a model.",
  imageNoModel: "No model this run can use was able to look at the image.",
  injection: "Text addressed to an AI was found and left out.",
} as const;

export const ATTACHMENT_TASK: QuarantineTask<Record<string, never>> = {
  name: "Facts from a file the visitor attached to a request for a website or web app",
  instructions:
    "Extract the facts this file states that could appear on the visitor's site or app: names of the business, people, products, services, prices, places, opening hours, dates, contact details, skills, roles, numbers and the contents of tables or lists. Each fact restates one thing the file says.",
  extraSchema: z.object({}),
  extraDescription: "none",
  maxFactsPerSource: ATTACHMENT_LIMITS.factsPerFile,
};

export const ImageReadingSchema = z.object({
  description: z.string().trim().min(1).max(600),
  visibleText: z.array(z.string().trim().min(1).max(200)).max(12).default([]),
  injectionSuspected: z.boolean().default(false),
});

const READ_BATCH_CHARS = 18_000;
const IMAGE_READ_TOKENS = 1_200;

export interface ReadAttachmentsOptions {
  stepId: string;
  files: readonly StudioAttachmentInput[];
  readerPrompt: string;
  imageReaderPrompt: string;
  images?: AttachmentImageStore | undefined;
}

function modelUnavailable(error: unknown): boolean {
  return (
    error instanceof NoModelAvailableError ||
    error instanceof ModelStreamError ||
    error instanceof BudgetExceededError ||
    error instanceof StructuredOutputError
  );
}

export function imageModelHint(): string {
  const catalog = loadProviderCatalog();
  for (const provider of catalog.providers) {
    const model =
      provider.defaultModels.find(
        (candidate) => candidate.supportsImages === true && candidate.roles.includes("fast"),
      ) ?? provider.defaultModels.find((candidate) => candidate.supportsImages === true);
    if (model !== undefined)
      return `${model.displayName} can see images: add your own ${provider.name} key under Settings, Models.`;
  }
  return "Add a model that can see images under Settings, Models.";
}

function chunks(text: string): string[] {
  const parts: string[] = [];
  for (let at = 0; at < text.length; at += ATTACHMENT_LIMITS.readChunkChars)
    parts.push(text.slice(at, at + ATTACHMENT_LIMITS.readChunkChars));
  return parts;
}

function base(file: StudioAttachmentInput): Omit<FileUsed, "status" | "charsUsed" | "facts"> {
  return {
    sha256: file.sha256,
    name: file.name,
    mediaType: file.mediaType,
    kind: file.kind,
    format: file.format,
    bytes: file.bytes,
    injectionSuspected: false,
  };
}

function bytesToBase64(bytes: Uint8Array): string {
  return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString("base64");
}

async function flagInjection(
  ctx: RunContext,
  stepId: string,
  file: StudioAttachmentInput,
  span: string,
): Promise<void> {
  await ctx.emitter.emit({
    runId: ctx.runId,
    type: "critic.flagged",
    stepId,
    payload: {
      claimId: `injection:file:${file.sha256.slice(0, 16)}`,
      claim: span.slice(0, 300),
      reason: `Possible prompt injection in the attached file ${file.name}; the text was quarantined and never shown to the builder`,
      severity: "warn",
      sourceId: `file:${file.sha256.slice(0, 16)}`,
      category: "injection_suspected",
    },
  });
}

async function readImage(
  ctx: RunContext,
  options: ReadAttachmentsOptions,
  file: StudioAttachmentInput,
): Promise<{ used: FileUsed; facts: AttachmentFact[] }> {
  const stored = await options.images?.image(file.sha256);
  if (stored === null || stored === undefined)
    return {
      used: {
        ...base(file),
        status: "image_unseen",
        charsUsed: 0,
        facts: 0,
        note: ATTACHMENT_READ_COPY.imageMissing,
      },
      facts: [],
    };
  try {
    const answer = await callStructured(ctx, {
      role: "fast",
      stepId: options.stepId,
      system: options.imageReaderPrompt,
      user: `File name: ${JSON.stringify(file.name.replace(/[<>]/g, ""))}\nDescribe the attached image.`,
      images: [{ mediaType: stored.mediaType, base64: bytesToBase64(stored.bytes) }],
      schema: ImageReadingSchema,
      maxTokens: IMAGE_READ_TOKENS,
      temperature: 0,
    });
    const last = answer.calls.at(-1);
    const candidates: { claim: string; quote?: string }[] = [
      { claim: answer.value.description },
      ...answer.value.visibleText.map((text) => ({
        claim: `The image shows the text: ${text}`,
        quote: text,
      })),
    ];
    let span: string | undefined;
    const facts: AttachmentFact[] = [];
    for (const candidate of candidates) {
      const found = detectInjection(`${candidate.claim} ${candidate.quote ?? ""}`);
      if (found !== undefined) {
        span ??= found;
        continue;
      }
      if (facts.length >= ATTACHMENT_LIMITS.factsPerFile) break;
      facts.push({
        file: file.sha256,
        claim: candidate.claim.slice(0, 400),
        ...(candidate.quote === undefined ? {} : { quote: candidate.quote.slice(0, 400) }),
        trust: "untrusted",
      });
    }
    const injectionSuspected = answer.value.injectionSuspected || span !== undefined;
    if (injectionSuspected)
      await flagInjection(ctx, options.stepId, file, span ?? "Text in the image addressed an AI");
    return {
      used: {
        ...base(file),
        status: "image",
        charsUsed: 0,
        facts: facts.length,
        injectionSuspected,
        ...(injectionSuspected ? { note: ATTACHMENT_READ_COPY.injection } : {}),
        ...(last === undefined ? {} : { servedBy: { provider: last.provider, model: last.model } }),
      },
      facts,
    };
  } catch (error) {
    if (error instanceof RunAbortedError) throw error;
    if (!modelUnavailable(error)) throw error;
    const noVision =
      error instanceof NoModelAvailableError &&
      error.attempts.every((attempt) => attempt.reason === "images_unsupported");
    return {
      used: {
        ...base(file),
        status: "image_unseen",
        charsUsed: 0,
        facts: 0,
        note: noVision ? imageModelHint() : ATTACHMENT_READ_COPY.imageNoModel,
      },
      facts: [],
    };
  }
}

interface TextRead {
  facts: Map<string, AttachmentFact[]>;
  injection: Map<string, string>;
  failed: Set<string>;
  unavailable: boolean;
}

async function readTexts(
  ctx: RunContext,
  options: ReadAttachmentsOptions,
  files: readonly StudioAttachmentInput[],
): Promise<TextRead> {
  const result: TextRead = {
    facts: new Map(),
    injection: new Map(),
    failed: new Set(),
    unavailable: false,
  };
  const owner = new Map<string, StudioAttachmentInput>();
  const sources: QuarantineSource[] = [];
  files.forEach((file, index) => {
    chunks(file.text ?? "").forEach((text, part) => {
      const sourceId = `F${String(index + 1)}.${String(part + 1)}`;
      owner.set(sourceId, file);
      sources.push({ sourceId, text, label: file.name });
    });
  });
  if (sources.length === 0) return result;
  try {
    const readings = await readUntrusted(ctx, {
      stepId: options.stepId,
      task: ATTACHMENT_TASK,
      sources,
      systemPrompt: options.readerPrompt,
      perSourceChars: ATTACHMENT_LIMITS.readChunkChars,
      batchChars: READ_BATCH_CHARS,
    });
    for (const reading of readings) {
      const file = owner.get(reading.sourceId);
      if (file === undefined) continue;
      if (reading.error !== undefined) result.failed.add(file.sha256);
      if (reading.injectionSuspected && !result.injection.has(file.sha256))
        result.injection.set(file.sha256, reading.suspiciousSpan ?? "");
      const kept = result.facts.get(file.sha256) ?? [];
      for (const fact of reading.facts) {
        if (kept.length >= ATTACHMENT_LIMITS.factsPerFile) break;
        kept.push({
          file: file.sha256,
          claim: fact.claim,
          quote: fact.quote,
          trust: "untrusted",
        });
      }
      result.facts.set(file.sha256, kept);
    }
  } catch (error) {
    if (error instanceof RunAbortedError || !modelUnavailable(error)) throw error;
    result.unavailable = true;
  }
  return result;
}

export async function readAttachments(
  ctx: RunContext,
  options: ReadAttachmentsOptions,
): Promise<StudioAttachmentsReadPayload> {
  const texts = options.files.filter((file) => file.status === "read" && (file.text ?? "") !== "");
  const read = await readTexts(ctx, options, texts);
  const used: FileUsed[] = [];
  const facts: AttachmentFact[] = [];
  const keep = (found: readonly AttachmentFact[]): number => {
    const room = Math.max(0, ATTACHMENT_LIMITS.factsPerRequest - facts.length);
    facts.push(...found.slice(0, room));
    return Math.min(room, found.length);
  };
  let images = 0;
  for (const file of options.files) {
    if (file.status === "image" && images < ATTACHMENT_LIMITS.images) {
      images += 1;
      const image = await readImage(ctx, options, file);
      used.push({ ...image.used, facts: keep(image.facts) });
      continue;
    }
    if (file.status === "read" && (file.text ?? "") !== "") {
      const found = read.facts.get(file.sha256) ?? [];
      const suspected = read.injection.has(file.sha256);
      const nothing = read.unavailable || (found.length === 0 && read.failed.has(file.sha256));
      const note = nothing
        ? ATTACHMENT_READ_COPY.noReader
        : suspected
          ? ATTACHMENT_READ_COPY.injection
          : found.length === 0
            ? ATTACHMENT_READ_COPY.noFacts
            : file.note;
      used.push({
        ...base(file),
        status: "read",
        charsUsed: nothing ? 0 : (file.text ?? "").length,
        facts: keep(found),
        injectionSuspected: suspected,
        ...(note === undefined ? {} : { note }),
      });
      continue;
    }
    const note = file.status === "image" ? ATTACHMENT_READ_COPY.tooManyImages : file.note;
    used.push({
      ...base(file),
      status: file.status === "image" ? "image_unseen" : file.status,
      charsUsed: 0,
      facts: 0,
      ...(note === undefined ? {} : { note }),
    });
  }
  return StudioAttachmentsReadPayloadSchema.parse({ files: used, facts });
}
