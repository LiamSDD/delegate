import { DrizzleAdapter } from "@auth/drizzle-adapter";
import { eq } from "drizzle-orm";
import NextAuth from "next-auth";
import Credentials from "next-auth/providers/credentials";
import GitHub from "next-auth/providers/github";
import { z } from "zod";

import { db } from "../db/client";
import { accounts, sessions, users, verificationTokens } from "../db/schema";
import { SEED_EMAIL, seedPassword } from "../db/seed";
import { authEnv, isPreview } from "./env";

const SignInSchema = z.object({ email: z.email(), password: z.string().min(1).max(200) });

export const { handlers, auth, signIn, signOut } = NextAuth(async () => {
  const env = authEnv();
  const database = await db();
  const preview = isPreview(env.secret);
  return {
    secret: env.secret,
    trustHost: true,
    session: { strategy: "jwt" },
    adapter: DrizzleAdapter(database, {
      usersTable: users,
      accountsTable: accounts,
      sessionsTable: sessions,
      verificationTokensTable: verificationTokens,
    }),
    providers: preview
      ? [
          Credentials({
            credentials: { email: {}, password: {} },
            async authorize(raw) {
              const parsed = SignInSchema.safeParse(raw);
              if (!parsed.success) return null;
              if (parsed.data.email !== SEED_EMAIL) return null;
              if (parsed.data.password !== seedPassword(env.secret)) return null;
              const [user] = await database
                .select()
                .from(users)
                .where(eq(users.email, SEED_EMAIL))
                .limit(1);
              return user ?? null;
            },
          }),
        ]
      : [GitHub({ clientId: env.githubId, clientSecret: env.githubSecret })],
  };
});
