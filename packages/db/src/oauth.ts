import { createHash, randomBytes } from "node:crypto";

import { and, eq, isNull, sql } from "drizzle-orm";
import { z } from "zod";

import { type Database, type TenantTx, withTenant } from "./client";
import { mintApiToken } from "./connections";
import { apiTokens, oauthClients, oauthCodes, oauthGrants } from "./schema";

export const OAUTH_CODE_PREFIX = "dlgoa_";
export const OAUTH_CLIENT_ID_PREFIX = "dlgoc_";
export const OAUTH_CODE_TTL_MS = 10 * 60_000;
export const OAUTH_TOKEN_NAME_MAX_CHARS = 80;
const OAUTH_CODE_PATTERN = /^dlgoa_[A-Za-z0-9_-]{43}$/;

export interface MintedOAuthCode {
  code: string;
  codeSha256: string;
}

export function hashOAuthCode(code: string): string {
  return createHash("sha256").update(code, "utf8").digest("hex");
}

export function mintOAuthCode(random: (size: number) => Buffer = randomBytes): MintedOAuthCode {
  const code = `${OAUTH_CODE_PREFIX}${random(32).toString("base64url")}`;
  return { code, codeSha256: hashOAuthCode(code) };
}

export function mintOAuthClientId(random: (size: number) => Buffer = randomBytes): string {
  return `${OAUTH_CLIENT_ID_PREFIX}${random(16).toString("base64url")}`;
}

export interface OAuthTenant {
  userId: string;
  workspaceId: string;
}

export interface NewOAuthCode {
  code: MintedOAuthCode;
  clientId: string;
  clientName: string;
  redirectUri: string;
  resource: string;
  scopes: readonly string[];
  codeChallenge: string;
  expiresAt: Date;
}

export async function createOAuthCode(
  db: Database,
  tenant: OAuthTenant,
  request: NewOAuthCode,
): Promise<{ grantId: string; codeId: string }> {
  return withTenant(db, tenant.userId, async (tx) => {
    const [grant] = await tx
      .insert(oauthGrants)
      .values({
        workspaceId: tenant.workspaceId,
        clientId: request.clientId,
        clientName: request.clientName,
        redirectUri: request.redirectUri,
        resource: request.resource,
        scopes: [...request.scopes],
      })
      .returning({ id: oauthGrants.id });
    if (grant === undefined) throw new Error("oauth grant insert returned no row");
    const [code] = await tx
      .insert(oauthCodes)
      .values({
        workspaceId: tenant.workspaceId,
        grantId: grant.id,
        codeSha256: request.code.codeSha256,
        codeChallenge: request.codeChallenge,
        expiresAt: request.expiresAt,
      })
      .returning({ id: oauthCodes.id });
    if (code === undefined) throw new Error("oauth code insert returned no row");
    return { grantId: grant.id, codeId: code.id };
  });
}

export interface ConsumedOAuthCode {
  codeId: string;
  workspaceId: string;
  userId: string;
  clientId: string;
  clientName: string;
  redirectUri: string;
  codeChallenge: string;
  resource: string;
  scopes: string[];
}

const ConsumedRowSchema = z.object({
  code_id: z.uuid(),
  workspace_id: z.uuid(),
  user_id: z.uuid(),
  client_id: z.string(),
  client_name: z.string(),
  redirect_uri: z.string(),
  code_challenge: z.string(),
  resource: z.string(),
  scopes: z.array(z.string()),
});

export async function consumeOAuthCode(
  db: Database,
  code: string,
): Promise<ConsumedOAuthCode | null> {
  if (!OAUTH_CODE_PATTERN.test(code)) return null;
  return db.transaction(async (tx) => {
    await tx.execute(sql`set local role delegate_app`);
    const result = await tx.execute(
      sql`select code_id, workspace_id, user_id, client_id, client_name, redirect_uri, code_challenge, resource, scopes from consume_oauth_code(${hashOAuthCode(code)})`,
    );
    const [row] = z.object({ rows: z.array(ConsumedRowSchema) }).parse(result).rows;
    if (row === undefined) return null;
    return {
      codeId: row.code_id,
      workspaceId: row.workspace_id,
      userId: row.user_id,
      clientId: row.client_id,
      clientName: row.client_name,
      redirectUri: row.redirect_uri,
      codeChallenge: row.code_challenge,
      resource: row.resource,
      scopes: row.scopes,
    };
  });
}

export async function issueOAuthAccessToken(
  db: Database,
  consumed: ConsumedOAuthCode,
  options: { expiresAt: Date },
): Promise<{ token: string; tokenId: string }> {
  const minted = mintApiToken();
  return withTenant(db, consumed.userId, async (tx) => {
    const [row] = await tx
      .insert(apiTokens)
      .values({
        workspaceId: consumed.workspaceId,
        name: `OAuth: ${consumed.clientName}`.slice(0, OAUTH_TOKEN_NAME_MAX_CHARS),
        prefix: minted.prefix,
        tokenHash: minted.tokenHash,
        audience: consumed.resource,
        scopes: consumed.scopes,
        expiresAt: options.expiresAt,
      })
      .returning({ id: apiTokens.id });
    if (row === undefined) throw new Error("oauth token insert returned no row");
    await tx
      .update(oauthCodes)
      .set({ tokenId: row.id })
      .where(and(eq(oauthCodes.id, consumed.codeId), isNull(oauthCodes.tokenId)));
    return { token: minted.token, tokenId: row.id };
  });
}

export interface OAuthClient {
  clientId: string;
  clientName: string;
  redirectUris: string[];
  createdAt: Date;
}

async function asApp<T>(db: Database, fn: (tx: TenantTx) => Promise<T>): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`set local role delegate_app`);
    return fn(tx);
  });
}

export async function registerOAuthClient(
  db: Database,
  request: { clientName: string; redirectUris: readonly string[] },
  random: (size: number) => Buffer = randomBytes,
): Promise<OAuthClient> {
  const [row] = await asApp(db, (tx) =>
    tx
      .insert(oauthClients)
      .values({
        clientId: mintOAuthClientId(random),
        clientName: request.clientName,
        redirectUris: [...request.redirectUris],
      })
      .returning(),
  );
  if (row === undefined) throw new Error("oauth client insert returned no row");
  return row;
}

export async function findOAuthClient(db: Database, clientId: string): Promise<OAuthClient | null> {
  if (!clientId.startsWith(OAUTH_CLIENT_ID_PREFIX)) return null;
  const [row] = await asApp(db, (tx) =>
    tx.select().from(oauthClients).where(eq(oauthClients.clientId, clientId)).limit(1),
  );
  return row ?? null;
}
