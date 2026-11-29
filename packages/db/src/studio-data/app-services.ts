import { sql, type SQL } from "drizzle-orm";
import { z } from "zod";

import { withTenant, type Database } from "../client";

interface Executor {
  execute(statement: SQL): Promise<unknown>;
}

async function rows<T extends z.ZodType>(
  row: T,
  tx: Executor,
  statement: SQL,
): Promise<z.infer<T>[]> {
  const result = await tx.execute(statement);
  return z.object({ rows: z.array(row) }).parse(result).rows;
}

const iso = z.union([z.date(), z.string()]).transform((value) => new Date(value).toISOString());
const isoOrNull = z
  .union([z.date(), z.string(), z.null()])
  .transform((value) => (value === null ? null : new Date(value).toISOString()));
const count = z.union([z.number(), z.string(), z.bigint()]).transform((value) => Number(value));

export const APP_SERVICE_LIMITS = {
  users: 5_000,
  invites: 500,
  fileBytes: 5_242_880,
  projectFileBytes: 26_214_400,
  buckets: 10,
  sessionDays: 30,
  resetMinutes: 30,
} as const;

export const APP_SIGNUP_MODES = ["open", "invite", "closed"] as const;
export const AppSignupModeSchema = z.enum(APP_SIGNUP_MODES);
export type AppSignupMode = z.infer<typeof AppSignupModeSchema>;

export const AppInviteViewSchema = z.strictObject({
  email: z.string(),
  createdAt: z.string(),
});
export type AppInviteView = z.infer<typeof AppInviteViewSchema>;

export type AppServiceRefusal =
  | "not_found"
  | "signups_closed"
  | "not_invited"
  | "invite_limit"
  | "email_taken"
  | "user_limit"
  | "bucket_exists"
  | "bucket_limit"
  | "file_too_large"
  | "file_quota"
  | "storage_full";

export class AppServiceError extends Error {
  override readonly name = "AppServiceError";
  constructor(
    readonly refusal: AppServiceRefusal,
    message: string,
  ) {
    super(message);
  }
}

function messageOf(error: unknown): string {
  const parts: string[] = [];
  let current: unknown = error;
  while (current instanceof Error) {
    parts.push(current.message);
    current = current.cause;
  }
  return parts.join(" | ");
}

const REFUSALS: readonly [RegExp, AppServiceRefusal, string][] = [
  [
    /studio_app_users_project_email_unique/,
    "email_taken",
    "An account with that email already exists.",
  ],
  [/studio_app_invites_project_email_unique/, "email_taken", "That email is already invited."],
  [
    /studio_app_buckets_project_name_unique/,
    "bucket_exists",
    "A bucket with that name already exists.",
  ],
  [
    /studio_project_services_file_quota|studio_project_services_file_count_quota/,
    "file_quota",
    `A project stores at most ${String(APP_SERVICE_LIMITS.projectFileBytes / 1_048_576)} MB of files.`,
  ],
  [
    /studio_app_files_bytes_bounded/,
    "file_too_large",
    `A file is at most ${String(APP_SERVICE_LIMITS.fileBytes / 1_048_576)} MB.`,
  ],
  [
    /project storage is full/,
    "storage_full",
    "Delegate's shared database is full right now, so nothing new can be stored.",
  ],
];

export type AppServiceResult<T> =
  { ok: true; value: T } | { ok: false; refusal: AppServiceRefusal; message: string };

async function guarded<T>(fn: () => Promise<T>): Promise<AppServiceResult<T>> {
  try {
    return { ok: true, value: await fn() };
  } catch (error) {
    if (error instanceof AppServiceError)
      return { ok: false, refusal: error.refusal, message: error.message };
    const message = messageOf(error);
    const hit = REFUSALS.find(([pattern]) => pattern.test(message));
    if (hit === undefined) throw error;
    return { ok: false, refusal: hit[1], message: hit[2] };
  }
}

function asApp<T>(db: Database, fn: (tx: Executor) => Promise<T>): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`set local role delegate_app`);
    return fn(tx);
  });
}

export interface AppActor {
  projectId: string;
  workspaceId: string;
  actorId: string;
}

export async function resolveAppActor(db: Database, projectId: string): Promise<AppActor | null> {
  if (!z.uuid().safeParse(projectId).success) return null;
  const [row] = await asApp(db, (tx) =>
    rows(
      z.object({ workspace_id: z.uuid(), actor_id: z.uuid() }),
      tx,
      sql`select * from studio_app_actor(${projectId}::uuid)`,
    ),
  );
  return row === undefined
    ? null
    : { projectId, workspaceId: row.workspace_id, actorId: row.actor_id };
}

export interface AppSession extends AppActor {
  sessionId: string;
  userId: string;
  email: string;
}

export async function resolveAppSession(
  db: Database,
  projectId: string,
  tokenHash: string,
): Promise<AppSession | null> {
  if (!z.uuid().safeParse(projectId).success) return null;
  const [row] = await asApp(db, (tx) =>
    rows(
      z.object({
        session_id: z.uuid(),
        user_id: z.uuid(),
        email: z.string(),
        workspace_id: z.uuid(),
        actor_id: z.uuid(),
      }),
      tx,
      sql`select * from resolve_studio_app_session(${projectId}::uuid, ${tokenHash})`,
    ),
  );
  return row === undefined
    ? null
    : {
        projectId,
        workspaceId: row.workspace_id,
        actorId: row.actor_id,
        sessionId: row.session_id,
        userId: row.user_id,
        email: row.email,
      };
}

export const AppUserViewSchema = z.strictObject({
  id: z.uuid(),
  email: z.string(),
  createdAt: z.string(),
  lastSignInAt: z.string().nullable(),
  disabled: z.boolean(),
});
export type AppUserView = z.infer<typeof AppUserViewSchema>;

const UserRow = z.object({
  id: z.uuid(),
  email: z.string(),
  created_at: iso,
  last_sign_in_at: isoOrNull,
  disabled_at: isoOrNull,
});

function userView(row: z.infer<typeof UserRow>): AppUserView {
  return {
    id: row.id,
    email: row.email,
    createdAt: row.created_at,
    lastSignInAt: row.last_sign_in_at,
    disabled: row.disabled_at !== null,
  };
}

const USER_COLUMNS = sql`id, email, created_at, last_sign_in_at, disabled_at`;

export const BucketViewSchema = z.strictObject({
  id: z.uuid(),
  name: z.string(),
  publicRead: z.boolean(),
  ownedFiles: z.boolean(),
  files: z.number().int().nonnegative(),
  bytes: z.number().int().nonnegative(),
  createdAt: z.string(),
});
export type BucketView = z.infer<typeof BucketViewSchema>;

export const FileViewSchema = z.strictObject({
  id: z.uuid(),
  name: z.string(),
  contentType: z.string(),
  bytes: z.number().int().nonnegative(),
  sha256: z.string(),
  ownerId: z.uuid().nullable(),
  createdAt: z.string(),
});
export type FileView = z.infer<typeof FileViewSchema>;

const BucketRow = z.object({
  id: z.uuid(),
  name: z.string(),
  public_read: z.boolean(),
  owned_files: z.boolean().default(false),
  files: count.default(0),
  bytes: count.default(0),
  created_at: iso,
});

function bucketView(row: z.infer<typeof BucketRow>): BucketView {
  return {
    id: row.id,
    name: row.name,
    publicRead: row.public_read,
    ownedFiles: row.owned_files,
    files: row.files,
    bytes: row.bytes,
    createdAt: row.created_at,
  };
}

const FileRow = z.object({
  id: z.uuid(),
  name: z.string(),
  content_type: z.string(),
  bytes: count,
  sha256: z.string(),
  owner_id: z.uuid().nullable().default(null),
  created_at: iso,
});

function fileView(row: z.infer<typeof FileRow>): FileView {
  return {
    id: row.id,
    name: row.name,
    contentType: row.content_type,
    bytes: row.bytes,
    sha256: row.sha256,
    ownerId: row.owner_id,
    createdAt: row.created_at,
  };
}

const bytesOf = z
  .union([z.instanceof(Uint8Array), z.string()])
  .transform((value) =>
    typeof value === "string"
      ? new Uint8Array(Buffer.from(value.startsWith("\\x") ? value.slice(2) : value, "hex"))
      : value,
  );

export interface StoredFile extends FileView {
  content: Uint8Array;
}

const ownerFilter = (owner: string | null): SQL =>
  owner === null ? sql`` : sql`and f.owner_id = ${owner}`;

export function createAppServicesStore(db: Database, actor: { userId: string }) {
  const as = <T>(fn: (tx: Executor) => Promise<T>) => withTenant(db, actor.userId, fn);

  async function bucket(tx: Executor, projectId: string, name: string) {
    const [row] = await rows(
      BucketRow,
      tx,
      sql`select id, name, public_read, owned_files, created_at from studio_app_buckets
          where project_id = ${projectId} and name = ${name}`,
    );
    if (row === undefined) throw new AppServiceError("not_found", "There is no such bucket.");
    return row;
  }

  return {
    signUp(
      scope: { projectId: string; workspaceId: string },
      input: { email: string; passwordHash: string },
    ) {
      return guarded(() =>
        as(async (tx) => {
          const [mode] = await rows(
            z.object({ app_signups: AppSignupModeSchema }),
            tx,
            sql`select app_signups from studio_project_services where project_id = ${scope.projectId}`,
          );
          if (mode?.app_signups === "closed")
            throw new AppServiceError("signups_closed", "Sign-ups are closed for this app.");
          if (mode?.app_signups === "invite") {
            const invited = await rows(
              z.object({ id: z.uuid() }),
              tx,
              sql`delete from studio_app_invites where project_id = ${scope.projectId} and email = ${input.email} returning id`,
            );
            if (invited.length === 0)
              throw new AppServiceError(
                "not_invited",
                "This app is invite-only, and this email has no invite.",
              );
          }
          const [total] = await rows(
            z.object({ n: count }),
            tx,
            sql`select count(*) as n from studio_app_users where project_id = ${scope.projectId}`,
          );
          if ((total?.n ?? 0) >= APP_SERVICE_LIMITS.users)
            throw new AppServiceError(
              "user_limit",
              `A project has at most ${APP_SERVICE_LIMITS.users.toLocaleString("en-GB")} users.`,
            );
          const [row] = await rows(
            UserRow,
            tx,
            sql`insert into studio_app_users (project_id, workspace_id, email, password_hash)
                values (${scope.projectId}, ${scope.workspaceId}, ${input.email}, ${input.passwordHash})
                returning ${USER_COLUMNS}`,
          );
          if (row === undefined)
            throw new AppServiceError("not_found", "The account was not created.");
          return userView(row);
        }),
      );
    },

    async passwordRecord(projectId: string, email: string) {
      const [row] = await as((tx) =>
        rows(
          z.object({ user_id: z.uuid(), password_hash: z.string(), disabled: z.boolean() }),
          tx,
          sql`select * from studio_app_password_hash(${projectId}::uuid, ${email})`,
        ),
      );
      return row === undefined
        ? null
        : { userId: row.user_id, passwordHash: row.password_hash, disabled: row.disabled };
    },

    async startSession(
      scope: { projectId: string; workspaceId: string },
      userId: string,
      tokenHash: string,
    ) {
      await as(async (tx) => {
        await tx.execute(
          sql`insert into studio_app_sessions (user_id, project_id, workspace_id, token_hash, expires_at)
              values (${userId}, ${scope.projectId}, ${scope.workspaceId}, ${tokenHash},
                      now() + make_interval(days => ${APP_SERVICE_LIMITS.sessionDays}))`,
        );
        await tx.execute(
          sql`update studio_app_users set last_sign_in_at = now() where id = ${userId} and project_id = ${scope.projectId}`,
        );
      });
    },

    async endSession(projectId: string, sessionId: string): Promise<boolean> {
      const ended = await as((tx) =>
        rows(
          z.object({ id: z.uuid() }),
          tx,
          sql`update studio_app_sessions set revoked_at = now()
              where id = ${sessionId} and project_id = ${projectId} and revoked_at is null returning id`,
        ),
      );
      return ended.length > 0;
    },

    async user(projectId: string, userId: string): Promise<AppUserView | null> {
      const [row] = await as((tx) =>
        rows(
          UserRow,
          tx,
          sql`select ${USER_COLUMNS} from studio_app_users where project_id = ${projectId} and id = ${userId}`,
        ),
      );
      return row === undefined ? null : userView(row);
    },

    async counts(projectId: string): Promise<{ users: number; buckets: number }> {
      const [row] = await as((tx) =>
        rows(
          z.object({ users: count, buckets: count }),
          tx,
          sql`select (select count(*) from studio_app_users where project_id = ${projectId}) as users,
                     (select count(*) from studio_app_buckets where project_id = ${projectId}) as buckets`,
        ),
      );
      return { users: row?.users ?? 0, buckets: row?.buckets ?? 0 };
    },

    async listUsers(projectId: string, limit = 500): Promise<AppUserView[]> {
      const found = await as((tx) =>
        rows(
          UserRow,
          tx,
          sql`select ${USER_COLUMNS} from studio_app_users where project_id = ${projectId}
              order by created_at desc limit ${Math.min(limit, APP_SERVICE_LIMITS.users)}`,
        ),
      );
      return found.map(userView);
    },

    setDisabled(projectId: string, userId: string, disabled: boolean) {
      return guarded(() =>
        as(async (tx) => {
          const [row] = await rows(
            UserRow,
            tx,
            sql`update studio_app_users set disabled_at = ${disabled ? sql`coalesce(disabled_at, now())` : sql`null`}
                where project_id = ${projectId} and id = ${userId} returning ${USER_COLUMNS}`,
          );
          if (row === undefined) throw new AppServiceError("not_found", "There is no such user.");
          if (disabled)
            await tx.execute(
              sql`update studio_app_sessions set revoked_at = now() where user_id = ${userId} and project_id = ${projectId} and revoked_at is null`,
            );
          return userView(row);
        }),
      );
    },

    async signupMode(projectId: string): Promise<AppSignupMode> {
      const [row] = await as((tx) =>
        rows(
          z.object({ app_signups: AppSignupModeSchema }),
          tx,
          sql`select app_signups from studio_project_services where project_id = ${projectId}`,
        ),
      );
      return row?.app_signups ?? "open";
    },

    setSignupMode(scope: { projectId: string }, mode: AppSignupMode) {
      return guarded(() =>
        as(async (tx) => {
          const [row] = await rows(
            z.object({ app_signups: AppSignupModeSchema }),
            tx,
            sql`update studio_project_services set app_signups = ${mode}
                where project_id = ${scope.projectId} returning app_signups`,
          );
          if (row === undefined)
            throw new AppServiceError("not_found", "There is no such project.");
          return row.app_signups;
        }),
      );
    },

    async listInvites(projectId: string): Promise<AppInviteView[]> {
      const found = await as((tx) =>
        rows(
          z.object({ email: z.string(), created_at: iso }),
          tx,
          sql`select email, created_at from studio_app_invites where project_id = ${projectId}
              order by created_at desc limit ${APP_SERVICE_LIMITS.invites}`,
        ),
      );
      return found.map((row) => ({ email: row.email, createdAt: row.created_at }));
    },

    invite(scope: { projectId: string; workspaceId: string }, email: string) {
      return guarded(() =>
        as(async (tx) => {
          const [existing] = await rows(
            z.object({ n: count }),
            tx,
            sql`select count(*) as n from studio_app_users where project_id = ${scope.projectId} and email = ${email}`,
          );
          if ((existing?.n ?? 0) > 0)
            throw new AppServiceError("email_taken", "An account with that email already exists.");
          const [total] = await rows(
            z.object({ n: count }),
            tx,
            sql`select count(*) as n from studio_app_invites where project_id = ${scope.projectId}`,
          );
          if ((total?.n ?? 0) >= APP_SERVICE_LIMITS.invites)
            throw new AppServiceError(
              "invite_limit",
              `A project keeps at most ${String(APP_SERVICE_LIMITS.invites)} open invites.`,
            );
          const [row] = await rows(
            z.object({ email: z.string(), created_at: iso }),
            tx,
            sql`insert into studio_app_invites (project_id, workspace_id, email, created_by)
                values (${scope.projectId}, ${scope.workspaceId}, ${email}, nullif(current_setting('app.user_id', true), '')::uuid)
                returning email, created_at`,
          );
          if (row === undefined)
            throw new AppServiceError("not_found", "The invite was not saved.");
          return { email: row.email, createdAt: row.created_at } satisfies AppInviteView;
        }),
      );
    },

    removeInvite(projectId: string, email: string) {
      return guarded(() =>
        as(async (tx) => {
          const [row] = await rows(
            z.object({ email: z.string() }),
            tx,
            sql`delete from studio_app_invites where project_id = ${projectId} and email = ${email} returning email`,
          );
          if (row === undefined) throw new AppServiceError("not_found", "There is no such invite.");
          return row.email;
        }),
      );
    },

    endAllSessions(projectId: string, userId: string) {
      return guarded(() =>
        as(async (tx) => {
          const [user] = await rows(
            z.object({ id: z.uuid() }),
            tx,
            sql`select id from studio_app_users where project_id = ${projectId} and id = ${userId}`,
          );
          if (user === undefined) throw new AppServiceError("not_found", "There is no such user.");
          const ended = await rows(
            z.object({ id: z.uuid() }),
            tx,
            sql`update studio_app_sessions set revoked_at = now()
                where user_id = ${userId} and project_id = ${projectId} and revoked_at is null returning id`,
          );
          return ended.length;
        }),
      );
    },

    deleteUser(projectId: string, userId: string) {
      return guarded(() =>
        as(async (tx) => {
          const [row] = await rows(
            z.object({ id: z.uuid() }),
            tx,
            sql`delete from studio_app_users where project_id = ${projectId} and id = ${userId} returning id`,
          );
          if (row === undefined) throw new AppServiceError("not_found", "There is no such user.");
          return row.id;
        }),
      );
    },

    async startReset(
      scope: { projectId: string; workspaceId: string },
      userId: string,
      tokenHash: string,
    ) {
      await as((tx) =>
        tx.execute(
          sql`insert into studio_app_password_resets (user_id, project_id, workspace_id, token_hash, expires_at)
              values (${userId}, ${scope.projectId}, ${scope.workspaceId}, ${tokenHash},
                      now() + make_interval(mins => ${APP_SERVICE_LIMITS.resetMinutes}))`,
        ),
      );
    },

    async finishReset(
      projectId: string,
      tokenHash: string,
      passwordHash: string,
    ): Promise<boolean> {
      return as(async (tx) => {
        const [target] = await rows(
          z.object({ reset_id: z.uuid(), user_id: z.uuid() }),
          tx,
          sql`select * from studio_app_reset_target(${projectId}::uuid, ${tokenHash})`,
        );
        if (target === undefined) return false;
        await tx.execute(
          sql`update studio_app_password_resets set used_at = now() where id = ${target.reset_id} and used_at is null`,
        );
        await tx.execute(
          sql`update studio_app_users set password_hash = ${passwordHash} where id = ${target.user_id} and project_id = ${projectId}`,
        );
        await tx.execute(
          sql`update studio_app_sessions set revoked_at = now() where user_id = ${target.user_id} and project_id = ${projectId} and revoked_at is null`,
        );
        return true;
      });
    },

    async listBuckets(projectId: string): Promise<BucketView[]> {
      const found = await as((tx) =>
        rows(
          BucketRow,
          tx,
          sql`select b.id, b.name, b.public_read, b.owned_files, b.created_at,
                     count(f.id) as files, coalesce(sum(f.bytes), 0) as bytes
              from studio_app_buckets b left join studio_app_files f on f.bucket_id = b.id
              where b.project_id = ${projectId} group by b.id order by b.name`,
        ),
      );
      return found.map(bucketView);
    },

    async usage(projectId: string) {
      const [row] = await as((tx) =>
        rows(
          z.object({ file_count: count, file_bytes: count }),
          tx,
          sql`select file_count, file_bytes from studio_project_services where project_id = ${projectId}`,
        ),
      );
      return {
        files: row?.file_count ?? 0,
        bytes: row?.file_bytes ?? 0,
        limit: APP_SERVICE_LIMITS.projectFileBytes,
        fileLimit: APP_SERVICE_LIMITS.fileBytes,
      };
    },

    createBucket(
      scope: { projectId: string; workspaceId: string },
      input: { name: string; publicRead: boolean; ownedFiles: boolean },
    ) {
      return guarded(() =>
        as(async (tx) => {
          const [total] = await rows(
            z.object({ n: count }),
            tx,
            sql`select count(*) as n from studio_app_buckets where project_id = ${scope.projectId}`,
          );
          if ((total?.n ?? 0) >= APP_SERVICE_LIMITS.buckets)
            throw new AppServiceError(
              "bucket_limit",
              `A project has at most ${String(APP_SERVICE_LIMITS.buckets)} buckets.`,
            );
          const [row] = await rows(
            BucketRow,
            tx,
            sql`insert into studio_app_buckets (project_id, workspace_id, name, public_read, owned_files)
                values (${scope.projectId}, ${scope.workspaceId}, ${input.name}, ${input.publicRead}, ${input.ownedFiles})
                returning id, name, public_read, owned_files, created_at`,
          );
          if (row === undefined)
            throw new AppServiceError("not_found", "The bucket was not created.");
          return bucketView(row);
        }),
      );
    },

    updateBucket(
      projectId: string,
      name: string,
      change: { publicRead?: boolean | undefined; ownedFiles?: boolean | undefined },
    ) {
      return guarded(() =>
        as(async (tx) => {
          const current = await bucket(tx, projectId, name);
          const [row] = await rows(
            BucketRow,
            tx,
            sql`update studio_app_buckets set public_read = ${change.publicRead ?? current.public_read},
                  owned_files = ${change.ownedFiles ?? current.owned_files}
                where id = ${current.id} returning id, name, public_read, owned_files, created_at`,
          );
          if (row === undefined) throw new AppServiceError("not_found", "There is no such bucket.");
          return bucketView(row);
        }),
      );
    },

    deleteBucket(projectId: string, name: string) {
      return guarded(() =>
        as(async (tx) => {
          const current = await bucket(tx, projectId, name);
          await tx.execute(sql`delete from studio_app_buckets where id = ${current.id}`);
          return name;
        }),
      );
    },

    bucket(projectId: string, name: string) {
      return guarded(() => as(async (tx) => bucketView(await bucket(tx, projectId, name))));
    },

    async exportFiles(
      projectId: string,
      visit: (bucket: string, file: StoredFile) => void,
    ): Promise<number> {
      return as(async (tx) => {
        const listed = await rows(
          z.object({ id: z.uuid(), bucket: z.string() }),
          tx,
          sql`select f.id, b.name as bucket from studio_app_files f join studio_app_buckets b on b.id = f.bucket_id
              where f.project_id = ${projectId} order by b.name, f.created_at`,
        );
        for (const entry of listed) {
          const [row] = await rows(
            FileRow.extend({ content: bytesOf }),
            tx,
            sql`select f.id, f.name, f.content_type, f.bytes, f.sha256, f.owner_id, f.created_at, f.content
                from studio_app_files f where f.id = ${entry.id}`,
          );
          if (row !== undefined) visit(entry.bucket, { ...fileView(row), content: row.content });
        }
        return listed.length;
      });
    },

    listFiles(projectId: string, name: string, owner: string | null = null) {
      return guarded(() =>
        as(async (tx) => {
          const current = await bucket(tx, projectId, name);
          const found = await rows(
            FileRow,
            tx,
            sql`select f.id, f.name, f.content_type, f.bytes, f.sha256, f.owner_id, f.created_at from studio_app_files f
                where f.bucket_id = ${current.id} ${ownerFilter(owner)} order by f.created_at desc limit 500`,
          );
          return found.map(fileView);
        }),
      );
    },

    putFile(
      scope: { projectId: string; workspaceId: string },
      name: string,
      file: {
        name: string;
        contentType: string;
        content: Uint8Array;
        sha256: string;
        owner: string | null;
      },
    ) {
      return guarded(() =>
        as(async (tx) => {
          if (file.content.byteLength > APP_SERVICE_LIMITS.fileBytes)
            throw new AppServiceError(
              "file_too_large",
              `A file is at most ${String(APP_SERVICE_LIMITS.fileBytes / 1_048_576)} MB.`,
            );
          const current = await bucket(tx, scope.projectId, name);
          const [row] = await rows(
            FileRow,
            tx,
            sql`insert into studio_app_files (bucket_id, project_id, workspace_id, owner_id, name, content_type, bytes, sha256, content)
                values (${current.id}, ${scope.projectId}, ${scope.workspaceId}, ${file.owner}::uuid, ${file.name}, ${file.contentType},
                        ${file.content.byteLength}, ${file.sha256}, ${Buffer.from(file.content)})
                returning id, name, content_type, bytes, sha256, owner_id, created_at`,
          );
          if (row === undefined) throw new AppServiceError("not_found", "The file was not stored.");
          return fileView(row);
        }),
      );
    },

    getFile(projectId: string, name: string, fileId: string, owner: string | null = null) {
      return guarded(() =>
        as(async (tx): Promise<StoredFile> => {
          if (!z.uuid().safeParse(fileId).success)
            throw new AppServiceError("not_found", "There is no such file.");
          const current = await bucket(tx, projectId, name);
          const [row] = await rows(
            FileRow.extend({ content: bytesOf }),
            tx,
            sql`select f.id, f.name, f.content_type, f.bytes, f.sha256, f.owner_id, f.created_at, f.content from studio_app_files f
                where f.bucket_id = ${current.id} and f.id = ${fileId} ${ownerFilter(owner)}`,
          );
          if (row === undefined) throw new AppServiceError("not_found", "There is no such file.");
          return { ...fileView(row), content: row.content };
        }),
      );
    },

    deleteFile(projectId: string, name: string, fileId: string, owner: string | null = null) {
      return guarded(() =>
        as(async (tx) => {
          if (!z.uuid().safeParse(fileId).success)
            throw new AppServiceError("not_found", "There is no such file.");
          const current = await bucket(tx, projectId, name);
          const [row] = await rows(
            z.object({ id: z.uuid() }),
            tx,
            sql`delete from studio_app_files f where f.bucket_id = ${current.id} and f.id = ${fileId} ${ownerFilter(owner)} returning f.id`,
          );
          if (row === undefined) throw new AppServiceError("not_found", "There is no such file.");
          return row.id;
        }),
      );
    },
  };
}

export type AppServicesStore = ReturnType<typeof createAppServicesStore>;

export function createPublicFileReader(db: Database) {
  const asReader = <T>(fn: (tx: Executor) => Promise<T>) =>
    db.transaction(async (tx) => {
      await tx.execute(sql`set local role delegate_public_reader`);
      return fn(tx);
    });
  return {
    async file(projectId: string, bucketName: string, fileId: string): Promise<StoredFile | null> {
      if (!z.uuid().safeParse(projectId).success || !z.uuid().safeParse(fileId).success)
        return null;
      const [row] = await asReader((tx) =>
        rows(
          FileRow.omit({ owner_id: true }).extend({ content: bytesOf }),
          tx,
          sql`select f.id, f.name, f.content_type, f.bytes, f.sha256, f.created_at, f.content
              from studio_app_files f join studio_app_buckets b on b.id = f.bucket_id
              where b.project_id = ${projectId} and b.name = ${bucketName} and f.id = ${fileId}`,
        ),
      );
      return row === undefined
        ? null
        : { ...fileView({ ...row, owner_id: null }), content: row.content };
    },
  };
}
