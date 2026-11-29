import { z } from "zod";

export const TokenListingSchema = z.object({
  id: z.string(),
  name: z.string(),
  prefix: z.string(),
  createdAt: z.string(),
  lastUsedAt: z.string().nullable(),
  revokedAt: z.string().nullable(),
  expiresAt: z.string().nullable(),
  access: z.enum(["full", "read"]),
});

export const CreatedTokenSchema = z.object({
  token: z.string().min(1),
  listing: TokenListingSchema,
});

const ConnectorToolSchema = z.object({
  name: z.string(),
  description: z.string(),
  readOnly: z.boolean(),
  withheld: z.boolean(),
});

export const ConnectorListingSchema = z.object({
  id: z.string(),
  name: z.string(),
  url: z.string(),
  host: z.string(),
  authHeaderName: z.string().nullable(),
  hasSecret: z.boolean(),
  tools: z.array(ConnectorToolSchema),
  toolsRefreshedAt: z.string().nullable(),
});

const InstallationSchema = z.object({
  id: z.string(),
  installationId: z.number(),
  accountLogin: z.string(),
  accountType: z.string(),
  repositorySelection: z.string(),
  repositories: z.array(z.string()),
  repositoriesVerified: z.boolean(),
  githubUserId: z.number().nullable(),
  githubLogin: z.string().nullable(),
  updatedAt: z.string(),
});

export const AutomationSchema = z.object({
  autoApprovePlans: z.boolean(),
  preapprovedTools: z.array(z.string()),
  changedTools: z.array(z.string()),
});

export const ConnectionsOverviewSchema = z.object({
  tokens: z.array(TokenListingSchema),
  connectors: z.array(ConnectorListingSchema),
  automation: AutomationSchema,
  github: z.object({
    configured: z.boolean(),
    installUrl: z.string().nullable(),
    installations: z.array(InstallationSchema),
  }),
  encryptionConfigured: z.boolean(),
});
export type ConnectionsOverviewView = z.infer<typeof ConnectionsOverviewSchema>;
