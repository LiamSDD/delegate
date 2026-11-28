import { sql } from "drizzle-orm";
import {
  check,
  index,
  pgPolicy,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";

import { apiTokens } from "./connections";
import { admins, appRole, currentUserId, definerPolicies, tenantPolicies } from "./rls";
import { users, workspaces } from "./tenancy";

export const OAUTH_SCOPES = ["missions:run", "agents:run"] as const;
export type OAuthScope = (typeof OAUTH_SCOPES)[number];

export const oauthClients = pgTable(
  "oauth_clients",
  {
    clientId: text("client_id").primaryKey(),
    clientName: text("client_name").notNull(),
    redirectUris: text("redirect_uris").array().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check("oauth_clients_client_id_format", sql`${t.clientId} ~ '^dlgoc_[A-Za-z0-9_-]{22}$'`),
    check("oauth_clients_name_length", sql`char_length(${t.clientName}) between 1 and 120`),
    check(
      "oauth_clients_redirect_uris_count",
      sql`cardinality(${t.redirectUris}) between 1 and 10`,
    ),
    pgPolicy("oauth_clients_select", { for: "select", to: appRole, using: sql`true` }),
    pgPolicy("oauth_clients_insert", { for: "insert", to: appRole, withCheck: sql`true` }),
  ],
).enableRLS();

export const oauthGrants = pgTable(
  "oauth_grants",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    createdBy: uuid("created_by")
      .notNull()
      .default(currentUserId)
      .references(() => users.id, { onDelete: "cascade" }),
    clientId: text("client_id").notNull(),
    clientName: text("client_name").notNull(),
    redirectUri: text("redirect_uri").notNull(),
    resource: text("resource").notNull(),
    scopes: text("scopes").array().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("oauth_grants_workspace_idx").on(t.workspaceId, t.createdAt),
    check("oauth_grants_client_id_length", sql`char_length(${t.clientId}) between 1 and 2048`),
    check("oauth_grants_client_name_length", sql`char_length(${t.clientName}) between 1 and 120`),
    check(
      "oauth_grants_redirect_uri_length",
      sql`char_length(${t.redirectUri}) between 1 and 2048`,
    ),
    check(
      "oauth_grants_resource_format",
      sql`${t.resource} ~ '^https?://' and char_length(${t.resource}) <= 300`,
    ),
    check(
      "oauth_grants_scopes_known",
      sql`cardinality(${t.scopes}) between 1 and 2 and ${t.scopes} <@ array['missions:run', 'agents:run']::text[]`,
    ),
    ...tenantPolicies(
      "oauth_grants",
      t.workspaceId,
      { select: admins, insert: admins },
      sql`${t.createdBy} = ${currentUserId}`,
    ),
    ...definerPolicies("oauth_grants", ["select", "delete"]),
  ],
).enableRLS();

export const oauthCodes = pgTable(
  "oauth_codes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    createdBy: uuid("created_by")
      .notNull()
      .default(currentUserId)
      .references(() => users.id, { onDelete: "cascade" }),
    grantId: uuid("grant_id")
      .notNull()
      .references(() => oauthGrants.id, { onDelete: "cascade" }),
    codeSha256: text("code_sha256").notNull(),
    codeChallenge: text("code_challenge").notNull(),
    codeChallengeMethod: text("code_challenge_method").notNull().default("S256"),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    usedAt: timestamp("used_at", { withTimezone: true }),
    tokenId: uuid("token_id").references(() => apiTokens.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique("oauth_codes_code_sha256_unique").on(t.codeSha256),
    index("oauth_codes_workspace_idx").on(t.workspaceId, t.createdAt),
    check("oauth_codes_code_sha256_format", sql`${t.codeSha256} ~ '^[0-9a-f]{64}$'`),
    check("oauth_codes_challenge_format", sql`${t.codeChallenge} ~ '^[A-Za-z0-9_-]{43}$'`),
    check("oauth_codes_challenge_method", sql`${t.codeChallengeMethod} = 'S256'`),
    check("oauth_codes_lifetime", sql`${t.expiresAt} <= ${t.createdAt} + interval '10 minutes'`),
    ...tenantPolicies(
      "oauth_codes",
      t.workspaceId,
      { select: admins, insert: admins, update: admins },
      sql`${t.createdBy} = ${currentUserId}`,
    ),
    ...definerPolicies("oauth_codes", ["select", "update", "delete"]),
  ],
).enableRLS();
