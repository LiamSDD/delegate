import { DrizzleAdapter } from "@auth/drizzle-adapter";
import { eq } from "drizzle-orm";
import NextAuth from "next-auth";
import Credentials from "next-auth/providers/credentials";
import GitHub from "next-auth/providers/github";
import { z } from "zod";

import { db, type Database } from "../db/client";
import { accounts, sessions, users, verificationTokens } from "../db/schema";
import { SEED_EMAIL, seedPassword } from "../db/seed";
import { appAuth, DataApiError } from "./delegate-data";
import { authEnv, databaseUrl, isPreview } from "./env";

const SignInSchema = z.object({ email: z.email(), password: z.string().min(1).max(200) });

export type SignUpResult = { ok: true } | { ok: false; message: string };

async function previewUser(
  database: Database,
  email: string,
  password: string,
  secret: string,
): Promise<{ id: string; email: string; name: string | null } | null> {
  if (email !== SEED_EMAIL || password !== seedPassword(secret)) return null;
  const [user] = await database.select().from(users).where(eq(users.email, SEED_EMAIL)).limit(1);
  return user === undefined ? null : { id: user.id, email: SEED_EMAIL, name: user.name };
}

async function delegateUser(
  email: string,
  password: string,
): Promise<{ id: string; email: string } | null> {
  const client = appAuth();
  if (client === null) return null;
  try {
    const signed = await client.signIn(email, password);
    return signed.user.disabled ? null : { id: signed.user.id, email: signed.user.email };
  } catch (error) {
    if (error instanceof DataApiError && error.status < 500) return null;
    throw error;
  }
}

export async function registerUser(email: string, password: string): Promise<SignUpResult> {
  const parsed = SignInSchema.safeParse({ email, password });
  if (!parsed.success) return { ok: false, message: "Enter an email address and a password." };
  if (isPreview(authEnv().secret))
    return {
      ok: false,
      message: "Sign-up is off in the preview. Sign in as the preview user instead.",
    };
  const client = appAuth();
  if (client === null)
    return {
      ok: false,
      message: "Sign-up is not set up yet: add a data key for this project in Delegate.",
    };
  try {
    await client.signUp(parsed.data.email, parsed.data.password);
    return { ok: true };
  } catch (error) {
    if (error instanceof DataApiError && error.status < 500)
      return { ok: false, message: error.message };
    throw error;
  }
}

export const { handlers, auth, signIn, signOut } = NextAuth(async () => {
  const env = authEnv();
  const preview = isPreview(env.secret);
  const database = preview || databaseUrl() !== null ? await db() : null;
  return {
    secret: env.secret,
    trustHost: true,
    session: { strategy: "jwt" },
    ...(database === null
      ? {}
      : {
          adapter: DrizzleAdapter(database, {
            usersTable: users,
            accountsTable: accounts,
            sessionsTable: sessions,
            verificationTokensTable: verificationTokens,
          }),
        }),
    providers: [
      Credentials({
        credentials: { email: {}, password: {} },
        async authorize(raw) {
          const parsed = SignInSchema.safeParse(raw);
          if (!parsed.success) return null;
          if (preview)
            return database === null
              ? null
              : previewUser(database, parsed.data.email, parsed.data.password, env.secret);
          return delegateUser(parsed.data.email, parsed.data.password);
        },
      }),
      ...(env.githubId !== null && env.githubSecret !== null && !preview
        ? [GitHub({ clientId: env.githubId, clientSecret: env.githubSecret })]
        : []),
    ],
  };
});
