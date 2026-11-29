import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createGuestWorkspace, withTenant } from "./client";
import { resolveApiToken } from "./connections";
import {
  consumeOAuthCode,
  createOAuthCode,
  findOAuthClient,
  issueOAuthAccessToken,
  mintOAuthCode,
  registerOAuthClient,
} from "./oauth";
import { apiTokens, oauthCodes } from "./schema";
import { asAppLogin, createTestDb, expectDatabaseError, type TestDb } from "./testing/pglite";

let harness: Awaited<ReturnType<typeof createTestDb>>;
let db: TestDb;

beforeAll(async () => {
  harness = await createTestDb();
  db = harness.db;
});

afterAll(async () => {
  await harness.client.close();
});

const guest = () => asAppLogin(db, () => createGuestWorkspace(db));
const CHALLENGE = "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM";
const RESOURCE = "https://delegate.example/api/mcp";

async function grantCode(
  owner: { userId: string; workspaceId: string },
  overrides: { expiresAt?: Date } = {},
) {
  const minted = mintOAuthCode();
  await asAppLogin(db, () =>
    createOAuthCode(db, owner, {
      code: minted,
      clientId: "https://client.example/oauth/metadata.json",
      clientName: "Example client",
      redirectUri: "https://client.example/callback",
      resource: RESOURCE,
      scopes: ["missions:run"],
      codeChallenge: CHALLENGE,
      expiresAt: overrides.expiresAt ?? new Date(Date.now() + 10 * 60_000),
    }),
  );
  return minted;
}

describe("OAuth authorization codes", () => {
  it("consumes a code once and returns its grant", async () => {
    const owner = await guest();
    const minted = await grantCode(owner);
    const consumed = await asAppLogin(db, () => consumeOAuthCode(db, minted.code));
    expect(consumed).toMatchObject({
      workspaceId: owner.workspaceId,
      userId: owner.userId,
      clientId: "https://client.example/oauth/metadata.json",
      clientName: "Example client",
      redirectUri: "https://client.example/callback",
      codeChallenge: CHALLENGE,
      resource: RESOURCE,
      scopes: ["missions:run"],
    });
    expect(await asAppLogin(db, () => consumeOAuthCode(db, minted.code))).toBeNull();
  });

  it("revokes the token issued from a code when the code is used again", async () => {
    const owner = await guest();
    const minted = await grantCode(owner);
    const consumed = await asAppLogin(db, () => consumeOAuthCode(db, minted.code));
    if (consumed === null) throw new Error("the code was not consumed");
    const issued = await asAppLogin(db, () =>
      issueOAuthAccessToken(db, consumed, { expiresAt: new Date(Date.now() + 3_600_000) }),
    );
    expect(issued.token).toMatch(/^dlg_/);
    const identity = await asAppLogin(db, () => resolveApiToken(db, issued.token));
    expect(identity).toMatchObject({
      workspaceId: owner.workspaceId,
      audience: RESOURCE,
      scopes: ["missions:run"],
    });
    expect(await asAppLogin(db, () => consumeOAuthCode(db, minted.code))).toBeNull();
    expect(await asAppLogin(db, () => resolveApiToken(db, issued.token))).toBeNull();
  });

  it("refuses and burns an expired code", async () => {
    const owner = await guest();
    const minted = await grantCode(owner, { expiresAt: new Date(Date.now() - 1_000) });
    expect(await asAppLogin(db, () => consumeOAuthCode(db, minted.code))).toBeNull();
    const [row] = await db
      .select({ usedAt: oauthCodes.usedAt })
      .from(oauthCodes)
      .where(eq(oauthCodes.codeSha256, minted.codeSha256));
    expect(row?.usedAt).not.toBeNull();
  });

  it("refuses an unknown or malformed code", async () => {
    expect(await asAppLogin(db, () => consumeOAuthCode(db, mintOAuthCode().code))).toBeNull();
    expect(await asAppLogin(db, () => consumeOAuthCode(db, "not-a-code"))).toBeNull();
  });

  it("only accepts S256 challenges and codes that live at most ten minutes", async () => {
    const owner = await guest();
    await expectDatabaseError(
      asAppLogin(db, () =>
        createOAuthCode(db, owner, {
          code: mintOAuthCode(),
          clientId: "dlgoc_abcdefghijklmnopqrstuv",
          clientName: "Long",
          redirectUri: "https://client.example/callback",
          resource: RESOURCE,
          scopes: ["agents:run"],
          codeChallenge: CHALLENGE,
          expiresAt: new Date(Date.now() + 60 * 60_000),
        }),
      ),
      /oauth_codes_lifetime/,
    );
    await expectDatabaseError(
      asAppLogin(db, () =>
        withTenant(db, owner.userId, (tx) =>
          tx.execute(
            sql`update oauth_codes set code_challenge_method = 'plain' where workspace_id = ${owner.workspaceId}::uuid`,
          ),
        ),
      ),
      /permission denied/,
    );
  });

  it("hides one workspace's codes from another", async () => {
    const owner = await guest();
    const other = await guest();
    await grantCode(owner);
    const seen = await asAppLogin(db, () =>
      withTenant(db, other.userId, (tx) =>
        tx
          .select({ id: oauthCodes.id })
          .from(oauthCodes)
          .where(eq(oauthCodes.workspaceId, owner.workspaceId)),
      ),
    );
    expect(seen).toEqual([]);
  });
});

describe("OAuth access tokens", () => {
  it("stop resolving once they expire", async () => {
    const owner = await guest();
    const minted = await grantCode(owner);
    const consumed = await asAppLogin(db, () => consumeOAuthCode(db, minted.code));
    if (consumed === null) throw new Error("the code was not consumed");
    const issued = await asAppLogin(db, () =>
      issueOAuthAccessToken(db, consumed, { expiresAt: new Date(Date.now() + 3_600_000) }),
    );
    await db
      .update(apiTokens)
      .set({ expiresAt: new Date(Date.now() - 1_000) })
      .where(eq(apiTokens.id, issued.tokenId));
    expect(await asAppLogin(db, () => resolveApiToken(db, issued.token))).toBeNull();
  });

  it("keep static tokens unbound: no audience, no scopes", async () => {
    await expectDatabaseError(
      db.insert(apiTokens).values({
        workspaceId: (await guest()).workspaceId,
        createdBy: (await guest()).userId,
        name: "half bound",
        prefix: "dlg_halfbnd1",
        tokenHash: "f".repeat(64),
        audience: RESOURCE,
      }),
      /api_tokens_oauth_fields/,
    );
  });

  it("let a static token carry an expiry and the read-only scope, and nothing broader", async () => {
    const owner = await guest();
    const row = (prefix: string, scopes: string[] | null) => ({
      workspaceId: owner.workspaceId,
      createdBy: owner.userId,
      name: "laptop",
      prefix,
      tokenHash: "e".repeat(64),
      expiresAt: new Date(Date.now() + 86_400_000),
      scopes,
    });
    await db.insert(apiTokens).values(row("dlg_expires1", null));
    await db.insert(apiTokens).values(row("dlg_readonl1", ["runs:read"]));
    await expectDatabaseError(
      db.insert(apiTokens).values(row("dlg_tooward1", ["missions:run"])),
      /api_tokens_oauth_fields/,
    );
    await expectDatabaseError(
      db.insert(apiTokens).values(row("dlg_unknown1", ["runs:write"])),
      /api_tokens_(scopes_known|oauth_fields)/,
    );
  });
});

describe("OAuth clients registered dynamically", () => {
  it("registers a client and finds it by id", async () => {
    const client = await asAppLogin(db, () =>
      registerOAuthClient(db, {
        clientName: "Legacy client",
        redirectUris: ["http://127.0.0.1:33418/callback"],
      }),
    );
    expect(client.clientId).toMatch(/^dlgoc_[A-Za-z0-9_-]{22}$/);
    expect(await asAppLogin(db, () => findOAuthClient(db, client.clientId))).toMatchObject({
      clientName: "Legacy client",
      redirectUris: ["http://127.0.0.1:33418/callback"],
    });
    expect(
      await asAppLogin(db, () => findOAuthClient(db, "dlgoc_unknownunknownunknow")),
    ).toBeNull();
  });
});
