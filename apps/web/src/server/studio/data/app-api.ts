import { createHash } from "node:crypto";

import {
  APP_SERVICE_LIMITS,
  createAppServicesStore,
  createDbProjectDataStore,
  createPublicFileReader,
  resolveAppActor,
  resolveAppSession,
  type AppActor,
  type AppServiceRefusal,
  type AppSession,
  type ResolvedDataKey,
  type StoredFile,
} from "@delegate/db/studio-data";
import { quotaAddress, STUDIO_QUOTAS, UNKNOWN_ADDRESS, type QuotaStore } from "@delegate/studio";
import { z } from "zod";

import { isStudioEnabled } from "@/flags";

import type { AppDatabase } from "../../db";
import type { SecretBox } from "../../secrets";
import { studioClientAddress } from "../http";
import { dataError, NO_STORE, readBody } from "./http";
import { guardedFetch, type IntegrationParts } from "./integrations";
import {
  APP_RESET_PREFIX,
  APP_SESSION_PREFIX,
  DUMMY_PASSWORD_HASH,
  hashPassword,
  newOpaqueToken,
  tokenHash,
  verifyPassword,
} from "./passwords";
import { projectEnv } from "./secrets";

type Env = Record<string, string | undefined>;

export interface AppApiContext {
  app: AppDatabase;
  projectId: string;
  request: Request;
  headers: Record<string, string>;
  quotas: QuotaStore;
  env: Env;
  allowedOrigins: ReadonlySet<string>;
  key: ResolvedDataKey | null;
  session: AppSession | null;
  box: () => SecretBox | null;
  outbound: Pick<IntegrationParts, "fetch" | "resolveDns">;
}

const EmailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .max(254)
  .pipe(z.email({ error: "Enter a valid email address" }));
const PasswordSchema = z
  .string()
  .min(8, { error: "Use at least 8 characters" })
  .max(200, { error: "Use at most 200 characters" });
const CredentialsSchema = z.strictObject({ email: EmailSchema, password: PasswordSchema });
const ResetSchema = z.strictObject({
  email: EmailSchema,
  redirectUrl: z.url({ protocol: /^https?$/ }).max(2_000),
});
const ConfirmSchema = z.strictObject({
  token: z.string().regex(/^dar_[A-Za-z0-9_-]{43}$/),
  password: PasswordSchema,
});

const AUTH_BODY_BYTES = 4_096;
const VERCEL_UPLOAD_BYTES = 4_194_304;

export function uploadLimit(env: Env): number {
  return (env.VERCEL?.trim() ?? "") === ""
    ? APP_SERVICE_LIMITS.fileBytes
    : Math.min(APP_SERVICE_LIMITS.fileBytes, VERCEL_UPLOAD_BYTES);
}
const SAFE_INLINE = new Set(["image/png", "image/jpeg", "image/gif", "image/webp", "image/avif"]);

const REFUSAL_STATUS: Readonly<Record<AppServiceRefusal, number>> = {
  not_found: 404,
  signups_closed: 403,
  not_invited: 403,
  invite_limit: 409,
  email_taken: 409,
  user_limit: 409,
  bucket_exists: 409,
  bucket_limit: 409,
  file_too_large: 413,
  file_quota: 409,
  storage_full: 507,
};

export function appRefusal(
  refusal: { refusal: AppServiceRefusal; message: string },
  headers: Record<string, string>,
): Response {
  return Response.json(
    { error: { code: refusal.refusal, message: refusal.message } },
    { status: REFUSAL_STATUS[refusal.refusal], headers: { ...NO_STORE, ...headers } },
  );
}

async function limit(
  context: AppApiContext,
  scope: "data.auth.ip.minute" | "data.auth.email.hour" | "data.reset.email.hour",
  subject: string,
): Promise<Response | null> {
  const rule = STUDIO_QUOTAS[scope];
  const taken = await context.quotas.take({
    scope,
    subject: createHash("sha256").update(`${context.projectId}:${subject}`).digest("hex"),
    limit: rule.limit,
    windowSeconds: rule.windowSeconds,
  });
  return taken.allowed
    ? null
    : dataError(429, "rate_limited", "Too many attempts; wait a little and try again.", {
        headers: { ...context.headers, "Retry-After": String(rule.windowSeconds) },
      });
}

export const CLIENT_IP_HEADER = "x-delegate-client-ip";

export function visitorAddress(context: Pick<AppApiContext, "key" | "request">): string {
  if (context.key !== null) {
    const forwarded = quotaAddress(context.request.headers.get(CLIENT_IP_HEADER));
    if (forwarded !== UNKNOWN_ADDRESS) return forwarded;
  }
  return studioClientAddress(context.request);
}

function sessionPayload(token: string) {
  return {
    token,
    expiresAt: new Date(Date.now() + 30 * 86_400_000).toISOString(),
  };
}

async function resetAvailable(
  context: AppApiContext,
  actor: AppActor,
): Promise<Readonly<Record<string, string>> | null> {
  const env = await projectEnv(context.projectId, {
    app: context.app,
    userId: actor.actorId,
    box: context.box(),
  }).catch(() => null);
  if (env?.RESEND_API_KEY === undefined || env.RESEND_FROM === undefined) return null;
  return env;
}

export async function serveAppAuth(
  context: AppApiContext,
  action: readonly string[],
): Promise<Response> {
  const { request, headers } = context;
  if (!isStudioEnabled(context.env, "appUsers"))
    return dataError(404, "not_available", "App sign-in is not available here.", { headers });
  const method = request.method.toUpperCase();
  const json = (body: unknown, status = 200) => Response.json(body, { status, headers });
  const route = action.join("/");
  const actor = await resolveAppActor(context.app.db, context.projectId);
  if (actor === null) return dataError(404, "not_found", "There is no such project.", { headers });
  const store = createAppServicesStore(context.app.db, { userId: actor.actorId });
  const ip = visitorAddress(context);

  if (method === "POST" && (route === "signup" || route === "signin")) {
    const limited = await limit(context, "data.auth.ip.minute", ip);
    if (limited !== null) return limited;
    const body = await readBody(request, CredentialsSchema, AUTH_BODY_BYTES, headers);
    if (!body.ok) return body.response;
    if (route === "signup") {
      const ensured = await createDbProjectDataStore(context.app.db, {
        userId: actor.actorId,
      }).ensure(context.projectId);
      if (!ensured.ok) return dataError(404, "not_found", "There is no such project.", { headers });
      const created = await store.signUp(actor, {
        email: body.value.email,
        passwordHash: await hashPassword(body.value.password),
      });
      if (!created.ok) return appRefusal(created, headers);
      const session = newOpaqueToken(APP_SESSION_PREFIX);
      await store.startSession(actor, created.value.id, session.hash);
      return json({ user: created.value, session: sessionPayload(session.token) }, 201);
    }
    const perEmail = await limit(context, "data.auth.email.hour", body.value.email);
    if (perEmail !== null) return perEmail;
    const record = await store.passwordRecord(context.projectId, body.value.email);
    const valid = await verifyPassword(
      body.value.password,
      record?.passwordHash ?? DUMMY_PASSWORD_HASH,
    );
    if (record === null || !valid)
      return dataError(401, "unauthorized", "The email or password is wrong.", { headers });
    if (record.disabled)
      return dataError(403, "forbidden", "This account is disabled.", { headers });
    const session = newOpaqueToken(APP_SESSION_PREFIX);
    await store.startSession(actor, record.userId, session.hash);
    const user = await store.user(context.projectId, record.userId);
    return json({ user, session: sessionPayload(session.token) });
  }

  if (route === "me" && method === "GET") {
    if (context.session === null)
      return dataError(
        401,
        "unauthorized",
        "Send the app user's session token as a Bearer token.",
        { headers },
      );
    const user = await store.user(context.projectId, context.session.userId);
    return user === null
      ? dataError(401, "unauthorized", "The session has ended.", { headers })
      : json({ user });
  }

  if (route === "signout" && method === "POST") {
    if (context.session === null)
      return dataError(
        401,
        "unauthorized",
        "Send the app user's session token as a Bearer token.",
        { headers },
      );
    await store.endSession(context.projectId, context.session.sessionId);
    return json({ signedOut: true });
  }

  if (route === "reset" && method === "POST") {
    const limited = await limit(context, "data.auth.ip.minute", ip);
    if (limited !== null) return limited;
    const body = await readBody(request, ResetSchema, AUTH_BODY_BYTES, headers);
    if (!body.ok) return body.response;
    const env = await resetAvailable(context, actor);
    if (env === null)
      return dataError(
        404,
        "not_available",
        "Password reset needs the Resend integration on this project.",
        { headers },
      );
    const target = new URL(body.value.redirectUrl);
    if (!context.allowedOrigins.has(target.origin))
      return dataError(
        400,
        "invalid_request",
        "redirectUrl must be on one of the project's published sites.",
        { headers },
      );
    const perEmail = await limit(context, "data.reset.email.hour", body.value.email);
    if (perEmail !== null) return json({ sent: true }, 202);
    const record = await store.passwordRecord(context.projectId, body.value.email);
    if (record !== null && !record.disabled) {
      const reset = newOpaqueToken(APP_RESET_PREFIX);
      await store.startReset(actor, record.userId, reset.hash);
      target.searchParams.set("reset_token", reset.token);
      await guardedFetch(context.outbound)("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${env.RESEND_API_KEY ?? ""}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          from: env.RESEND_FROM,
          to: [body.value.email],
          subject: "Reset your password",
          text: `Someone asked to reset the password for ${body.value.email}. Open this link within 30 minutes to choose a new one:\n\n${target.href}\n\nIf it was not you, ignore this email.`,
        }),
      });
    }
    return json({ sent: true }, 202);
  }

  if (route === "reset/confirm" && method === "POST") {
    const limited = await limit(context, "data.auth.ip.minute", ip);
    if (limited !== null) return limited;
    const body = await readBody(request, ConfirmSchema, AUTH_BODY_BYTES, headers);
    if (!body.ok) return body.response;
    const done = await store.finishReset(
      context.projectId,
      tokenHash(body.value.token),
      await hashPassword(body.value.password),
    );
    return done
      ? json({ reset: true })
      : dataError(
          400,
          "invalid_request",
          "The reset link is wrong, used or older than 30 minutes.",
          { headers },
        );
  }

  return dataError(
    404,
    "not_found",
    "Use /auth/signup, /auth/signin, /auth/me, /auth/signout or /auth/reset.",
    { headers },
  );
}

const BucketNameSchema = z.string().regex(/^[a-z][a-z0-9_-]{0,47}$/);
const FileNameSchema = z
  .string()
  .trim()
  .min(1)
  .max(200)
  .refine((name) => !/[/\\\p{Cc}]/u.test(name), {
    error: "A file name has no slashes or control characters",
  });

export function fileResponse(
  file: StoredFile,
  headers: Record<string, string>,
  publicFile: boolean,
): Response {
  const inline = SAFE_INLINE.has(file.contentType);
  const safeName = file.name.replace(/["\\\r\n]/g, "_");
  return new Response(new Uint8Array(file.content), {
    status: 200,
    headers: {
      ...headers,
      "Content-Type": inline ? file.contentType : "application/octet-stream",
      "Content-Length": String(file.content.byteLength),
      "Content-Disposition": `${inline ? "inline" : "attachment"}; filename="${safeName}"; filename*=UTF-8''${encodeURIComponent(file.name)}`,
      "Content-Security-Policy": "default-src 'none'; sandbox",
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": publicFile ? "public, max-age=60" : "no-store",
      ETag: `"${file.sha256}"`,
    },
  });
}

function megabytes(bytes: number): string {
  return String(Math.round((bytes / 1_048_576) * 100) / 100);
}

export async function readUpload(
  request: Request,
  maxBytes: number,
): Promise<
  | { ok: true; name: string; contentType: string; content: Uint8Array; sha256: string }
  | { ok: false; status: number; message: string }
> {
  const name = FileNameSchema.safeParse(new URL(request.url).searchParams.get("name") ?? "");
  if (!name.success)
    return { ok: false, status: 400, message: "Add ?name= with the file name (no slashes)." };
  const declared = Number(request.headers.get("content-length") ?? "0");
  if (declared > maxBytes)
    return {
      ok: false,
      status: 413,
      message: `A file is at most ${megabytes(maxBytes)} MB.`,
    };
  const content = new Uint8Array(await request.arrayBuffer());
  if (content.byteLength > maxBytes)
    return {
      ok: false,
      status: 413,
      message: `A file is at most ${megabytes(maxBytes)} MB.`,
    };
  const type =
    (request.headers.get("content-type") ?? "application/octet-stream")
      .split(";")[0]
      ?.trim()
      .toLowerCase() ?? "";
  const contentType =
    /^[a-z0-9.+-]+\/[a-z0-9.+-]+$/.test(type) && type.length <= 100
      ? type
      : "application/octet-stream";
  return {
    ok: true,
    name: name.data,
    contentType,
    content,
    sha256: createHash("sha256").update(content).digest("hex"),
  };
}

export async function serveAppStorage(
  context: AppApiContext,
  rest: readonly string[],
): Promise<Response> {
  const { request, headers } = context;
  if (!isStudioEnabled(context.env, "appStorage"))
    return dataError(404, "not_available", "File storage is not available here.", { headers });
  const [bucketRaw, fileId, extra] = rest;
  const bucketName = BucketNameSchema.safeParse(bucketRaw);
  if (!bucketName.success || extra !== undefined)
    return dataError(404, "not_found", "Use /storage/{bucket} or /storage/{bucket}/{fileId}.", {
      headers,
    });
  const method = request.method.toUpperCase();
  const json = (body: unknown, status = 200) => Response.json(body, { status, headers });

  if (context.key === null && context.session === null) {
    if (method !== "GET" || fileId === undefined)
      return dataError(
        401,
        "unauthorized",
        "Send the project's data key or an app user's session token.",
        { headers },
      );
    const file = await createPublicFileReader(context.app.db).file(
      context.projectId,
      bucketName.data,
      fileId,
    );
    return file === null
      ? dataError(404, "not_found", "There is no such public file.", { headers })
      : fileResponse(file, headers, true);
  }

  const actorId = context.key?.userId ?? context.session?.actorId ?? "";
  const workspaceId = context.key?.workspaceId ?? context.session?.workspaceId ?? "";
  const store = createAppServicesStore(context.app.db, { userId: actorId });
  const bucket = await store.bucket(context.projectId, bucketName.data);
  if (!bucket.ok) return appRefusal(bucket, headers);
  let owner: string | null = null;
  if (context.key === null && context.session !== null) {
    if (!bucket.value.ownedFiles) {
      if (method === "GET" && fileId !== undefined && bucket.value.publicRead) {
        const file = await createPublicFileReader(context.app.db).file(
          context.projectId,
          bucketName.data,
          fileId,
        );
        return file === null
          ? dataError(404, "not_found", "There is no such file.", { headers })
          : fileResponse(file, headers, true);
      }
      return dataError(
        403,
        "forbidden",
        "This bucket is not set to files owned by app users; use the project's data key.",
        { headers },
      );
    }
    owner = context.session.userId;
  }

  if (method === "GET" && fileId === undefined) {
    const files = await store.listFiles(context.projectId, bucketName.data, owner);
    return files.ok ? json({ files: files.value }) : appRefusal(files, headers);
  }
  if (method === "GET" && fileId !== undefined) {
    const file = await store.getFile(context.projectId, bucketName.data, fileId, owner);
    return file.ok ? fileResponse(file.value, headers, false) : appRefusal(file, headers);
  }
  if (method === "POST" && fileId === undefined) {
    const upload = await readUpload(request, uploadLimit(context.env));
    if (!upload.ok)
      return dataError(
        upload.status,
        upload.status === 413 ? "too_large" : "invalid_request",
        upload.message,
        { headers },
      );
    const stored = await store.putFile(
      { projectId: context.projectId, workspaceId },
      bucketName.data,
      {
        name: upload.name,
        contentType: upload.contentType,
        content: upload.content,
        sha256: upload.sha256,
        owner,
      },
    );
    return stored.ok ? json({ file: stored.value }, 201) : appRefusal(stored, headers);
  }
  if (method === "DELETE" && fileId !== undefined) {
    const deleted = await store.deleteFile(context.projectId, bucketName.data, fileId, owner);
    return deleted.ok ? json({ deleted: deleted.value }) : appRefusal(deleted, headers);
  }
  return dataError(
    405,
    "method_not_allowed",
    "Use GET or POST on a bucket, GET or DELETE on a file.",
    { headers },
  );
}

export function sessionDataStore(app: AppDatabase, session: AppSession) {
  return createDbProjectDataStore(app.db, { userId: session.actorId });
}

export async function resolveSessionToken(
  app: AppDatabase,
  projectId: string,
  token: string,
): Promise<AppSession | null> {
  if (!/^das_[A-Za-z0-9_-]{43}$/.test(token)) return null;
  return resolveAppSession(app.db, projectId, tokenHash(token));
}
