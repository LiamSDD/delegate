import { apiTokens, mintApiToken, resolveApiToken, withTenant } from "@delegate/db";
import { and, desc, eq, gt, isNull, or } from "drizzle-orm";
import { z } from "zod";

import type { AppDatabase } from "./db";
import type { GuestSession } from "./session";
import { audienceAllows } from "./token-audience";

export const MAX_ACTIVE_TOKENS = 10;
export const TOKEN_LIFETIME_DAYS = [7, 30, 90] as const;
export const DEFAULT_TOKEN_LIFETIME_DAYS = 90;
export const READ_ONLY_SCOPE = "runs:read";
const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

export const UNAUTHORIZED_MESSAGE =
  "The API token is missing, invalid, revoked or expired, or it is read-only and this request changes something.";

export interface TokenSession extends GuestSession {
  tokenId: string;
  scopes?: readonly string[] | null;
  agentId?: string;
}

export type TokenAccess = "full" | "read";

export interface ApiTokenListing {
  id: string;
  name: string;
  prefix: string;
  createdAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
  expiresAt: string | null;
  access: TokenAccess;
}

export const CreateTokenRequestSchema = z.strictObject({
  name: z.string().trim().min(1).max(80),
  lifetimeDays: z
    .union(TOKEN_LIFETIME_DAYS.map((days) => z.literal(days)))
    .default(DEFAULT_TOKEN_LIFETIME_DAYS),
  access: z.enum(["full", "read"]).default("full"),
});
export type CreateTokenRequest = z.infer<typeof CreateTokenRequestSchema>;

export function isReadOnlyToken(scopes: readonly string[] | null | undefined): boolean {
  return scopes?.length === 1 && scopes[0] === READ_ONLY_SCOPE;
}

function accessOf(scopes: readonly string[] | null): TokenAccess {
  return isReadOnlyToken(scopes) ? "read" : "full";
}

export function bearerToken(request: Request): string | null {
  const header = request.headers.get("authorization");
  if (header === null) return null;
  const match = /^Bearer\s+(\S+)\s*$/i.exec(header);
  return match?.[1] ?? "";
}

export function hasBearer(request: Request): boolean {
  return request.headers.get("authorization") !== null;
}

export async function authenticateBearer(
  app: AppDatabase,
  request: Request,
  options: { audience?: string; checksScopes?: boolean } = {},
): Promise<TokenSession | null> {
  const token = bearerToken(request);
  if (token === null || token === "") return null;
  const identity = await resolveApiToken(app.db, token);
  if (identity === null) return null;
  if (!audienceAllows(identity.audience, options.audience)) return null;
  if (
    options.checksScopes !== true &&
    isReadOnlyToken(identity.scopes) &&
    !SAFE_METHODS.has(request.method.toUpperCase())
  )
    return null;
  return {
    userId: identity.userId,
    workspaceId: identity.workspaceId,
    tokenId: identity.tokenId,
    scopes: identity.scopes,
  };
}

export class TokenLimitError extends Error {
  override readonly name = "TokenLimitError";
}

export async function createApiToken(
  app: AppDatabase,
  session: GuestSession,
  name: string,
  options: Partial<Omit<CreateTokenRequest, "name">> & { now?: Date } = {},
): Promise<{ token: string; listing: ApiTokenListing }> {
  const minted = mintApiToken();
  const now = options.now ?? new Date();
  const lifetimeDays = options.lifetimeDays ?? DEFAULT_TOKEN_LIFETIME_DAYS;
  const expiresAt = new Date(now.getTime() + lifetimeDays * 86_400_000);
  const scopes = options.access === "read" ? [READ_ONLY_SCOPE] : null;
  return withTenant(app.db, session.userId, async (tx) => {
    const active = await tx
      .select({ id: apiTokens.id })
      .from(apiTokens)
      .where(
        and(
          eq(apiTokens.workspaceId, session.workspaceId),
          isNull(apiTokens.revokedAt),
          isNull(apiTokens.audience),
        ),
      );
    if (active.length >= MAX_ACTIVE_TOKENS)
      throw new TokenLimitError(`A workspace can have at most ${MAX_ACTIVE_TOKENS} active tokens.`);
    const [row] = await tx
      .insert(apiTokens)
      .values({
        workspaceId: session.workspaceId,
        name,
        prefix: minted.prefix,
        tokenHash: minted.tokenHash,
        expiresAt,
        scopes,
      })
      .returning({
        id: apiTokens.id,
        name: apiTokens.name,
        prefix: apiTokens.prefix,
        createdAt: apiTokens.createdAt,
      });
    if (row === undefined) throw new Error("token insert returned no row");
    return {
      token: minted.token,
      listing: {
        id: row.id,
        name: row.name,
        prefix: row.prefix,
        createdAt: row.createdAt.toISOString(),
        lastUsedAt: null,
        revokedAt: null,
        expiresAt: expiresAt.toISOString(),
        access: accessOf(scopes),
      },
    };
  });
}

export async function listApiTokens(
  app: AppDatabase,
  session: GuestSession,
): Promise<ApiTokenListing[]> {
  const rows = await withTenant(app.db, session.userId, (tx) =>
    tx
      .select({
        id: apiTokens.id,
        name: apiTokens.name,
        prefix: apiTokens.prefix,
        createdAt: apiTokens.createdAt,
        lastUsedAt: apiTokens.lastUsedAt,
        revokedAt: apiTokens.revokedAt,
        expiresAt: apiTokens.expiresAt,
        scopes: apiTokens.scopes,
      })
      .from(apiTokens)
      .where(
        and(
          eq(apiTokens.workspaceId, session.workspaceId),
          or(isNull(apiTokens.expiresAt), gt(apiTokens.expiresAt, new Date())),
        ),
      )
      .orderBy(desc(apiTokens.createdAt)),
  );
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    prefix: row.prefix,
    createdAt: row.createdAt.toISOString(),
    lastUsedAt: row.lastUsedAt?.toISOString() ?? null,
    revokedAt: row.revokedAt?.toISOString() ?? null,
    expiresAt: row.expiresAt?.toISOString() ?? null,
    access: accessOf(row.scopes),
  }));
}

export async function revokeApiToken(
  app: AppDatabase,
  session: GuestSession,
  tokenId: string,
): Promise<boolean> {
  if (!z.uuid().safeParse(tokenId).success) return false;
  const rows = await withTenant(app.db, session.userId, (tx) =>
    tx
      .update(apiTokens)
      .set({ revokedAt: new Date() })
      .where(
        and(
          eq(apiTokens.id, tokenId),
          eq(apiTokens.workspaceId, session.workspaceId),
          isNull(apiTokens.revokedAt),
        ),
      )
      .returning({ id: apiTokens.id }),
  );
  return rows.length === 1;
}
