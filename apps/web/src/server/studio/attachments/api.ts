import { imageModelHint } from "@delegate/runtime/server";
import {
  ATTACHMENT_LIMITS,
  AttachmentUploadedSchema,
  STUDIO_COPY,
  STUDIO_QUOTAS,
  quotaLimit,
  type StudioAttachmentInput,
} from "@delegate/studio";

import type { ApiDeps } from "../../api";
import type { AppDatabase } from "../../db";
import type { GuestSession } from "../../session";
import { storageCost, takeStudioQuotas, type StudioFailure } from "../create-project";
import { guardStudio, studioClientAddress, studioError, studioSession } from "../http";
import { studioIdentity } from "../store";
import { extractAttachment } from "./extract";
import { ATTACHMENT_STORE_COPY, loadAttachments, saveAttachment } from "./store";

type Env = Record<string, string | undefined>;

export const ATTACHMENT_API_COPY = {
  notMultipart: "Send the file as multipart/form-data with one field named file.",
  noFile: "The request has no file.",
  tooLarge: "Files can be up to 10 MB each.",
  requestTooLarge: "Attached files can be 25 MB in all for one request.",
  budgetUsed: `The request's ${ATTACHMENT_LIMITS.requestChars.toLocaleString("en-US")}-character reading budget was used by earlier files.`,
  tooManyImages: `At most ${String(ATTACHMENT_LIMITS.images)} images can be shown to a model in one request.`,
} as const;

const FORM_OVERHEAD_BYTES = 64 * 1024;

function respond(status: number, body: unknown, headers: Record<string, string>): Response {
  return Response.json(body, {
    status,
    headers: { "Cache-Control": "no-store", "X-Robots-Tag": "noindex, nofollow", ...headers },
  });
}

async function readFile(
  request: Request,
  headers: Record<string, string>,
): Promise<File | Response> {
  const fail = (status: number, message: string) =>
    studioError(status, "invalid_request", message, { headers });
  const type = request.headers.get("content-type") ?? "";
  if (!type.toLowerCase().startsWith("multipart/form-data"))
    return fail(415, ATTACHMENT_API_COPY.notMultipart);
  const declared = Number.parseInt(request.headers.get("content-length") ?? "", 10);
  if (Number.isFinite(declared) && declared > ATTACHMENT_LIMITS.fileBytes + FORM_OVERHEAD_BYTES)
    return fail(413, ATTACHMENT_API_COPY.tooLarge);
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return fail(400, ATTACHMENT_API_COPY.notMultipart);
  }
  const file = form.get("file");
  if (!(file instanceof File)) return fail(400, ATTACHMENT_API_COPY.noFile);
  if (file.size > ATTACHMENT_LIMITS.fileBytes) return fail(413, ATTACHMENT_API_COPY.tooLarge);
  return file;
}

export async function handleUploadAttachment(
  request: Request,
  deps: ApiDeps,
  env: Env = process.env,
): Promise<Response> {
  const guarded = guardStudio(env, "attachments");
  if (guarded !== null) return guarded;
  const studio = await studioSession(request, deps, { write: true });
  if (studio instanceof Response) return studio;
  const file = await readFile(request, studio.headers);
  if (file instanceof Response) return file;
  const scope = { workspaceId: studio.session.workspaceId, userId: studio.session.userId };
  const available = (await deps.attachmentVision?.(scope).catch(() => false)) ?? false;
  const extraction = await extractAttachment(
    { name: file.name, bytes: new Uint8Array(await file.arrayBuffer()), declaredType: file.type },
    { available, hint: imageModelHint() },
  );
  if (!extraction.ok)
    return studioError(
      extraction.refusal === "too_large" ? 413 : extraction.refusal === "executable" ? 415 : 400,
      "invalid_request",
      extraction.message,
      { headers: studio.headers },
    );
  const parts = await deps.studio?.(studio.app, {
    runId: "00000000-0000-0000-0000-000000000000",
    workspaceId: scope.workspaceId,
    userId: scope.userId,
  });
  if (parts === undefined)
    return studioError(503, "not_available", "Studio is not ready here.", {
      headers: studio.headers,
    });
  const identity = await studioIdentity(studio.app, studio.session);
  const stored = (extraction.image?.bytes.byteLength ?? 0) + (extraction.text?.length ?? 0);
  const quota = await takeStudioQuotas(
    parts,
    [
      {
        scope: "storage.ip.day",
        subject: studioClientAddress(request),
        limit: quotaLimit("storage.ip.day", identity.tier === "guest"),
        windowSeconds: STUDIO_QUOTAS["storage.ip.day"].windowSeconds,
        cost: storageCost(Math.max(1, stored)),
      },
    ],
    {},
    STUDIO_COPY.storageFull,
    deps.now?.() ?? new Date(),
  );
  if (quota !== null)
    return studioError(quota.status, quota.code, quota.message, { headers: studio.headers });
  const saved = await saveAttachment(studio.app, scope, extraction);
  if (!saved.ok)
    return studioError(429, "limit_reached", ATTACHMENT_STORE_COPY.full, {
      headers: studio.headers,
    });
  return respond(
    201,
    AttachmentUploadedSchema.parse({ attachment: extraction.attachment }),
    studio.headers,
  );
}

export type ResolvedAttachments =
  { ok: true; files: StudioAttachmentInput[] | undefined } | { ok: false; failure: StudioFailure };

export async function resolveAttachments(
  app: AppDatabase,
  session: GuestSession,
  refs: readonly string[] | undefined,
): Promise<ResolvedAttachments> {
  if (refs === undefined || refs.length === 0) return { ok: true, files: undefined };
  const loaded = await loadAttachments(
    app,
    { workspaceId: session.workspaceId, userId: session.userId },
    refs,
  );
  if (!loaded.ok)
    return {
      ok: false,
      failure: { status: 400, code: "invalid_request", message: ATTACHMENT_STORE_COPY.missing },
    };
  const bytes = loaded.files.reduce((sum, file) => sum + file.bytes, 0);
  if (bytes > ATTACHMENT_LIMITS.requestBytes)
    return {
      ok: false,
      failure: {
        status: 413,
        code: "invalid_request",
        message: ATTACHMENT_API_COPY.requestTooLarge,
      },
    };
  if (loaded.files.filter((file) => file.status === "image").length > ATTACHMENT_LIMITS.images)
    return {
      ok: false,
      failure: { status: 400, code: "invalid_request", message: ATTACHMENT_API_COPY.tooManyImages },
    };
  let budget = ATTACHMENT_LIMITS.requestChars;
  const files = loaded.files.map((file): StudioAttachmentInput => {
    if (file.text === undefined) return file;
    const text = file.text.slice(0, Math.max(0, budget));
    budget -= text.length;
    const meta = {
      sha256: file.sha256,
      name: file.name,
      mediaType: file.mediaType,
      kind: file.kind,
      format: file.format,
      bytes: file.bytes,
    };
    return text === ""
      ? {
          ...meta,
          status: file.status === "read" ? "metadata" : file.status,
          chars: 0,
          truncated: true,
          note: ATTACHMENT_API_COPY.budgetUsed,
        }
      : {
          ...meta,
          status: file.status,
          chars: text.length,
          truncated: file.truncated || text.length < file.text.length,
          text,
          ...(file.note === undefined ? {} : { note: file.note }),
        };
  });
  return { ok: true, files };
}
