import { z } from "zod";

export const GITHUB_APP_VARIABLES = [
  { name: "GITHUB_APP_ID", purpose: "opens pull requests" },
  { name: "GITHUB_APP_PRIVATE_KEY", purpose: "opens pull requests" },
  { name: "GITHUB_APP_CLIENT_ID", purpose: "Connect GitHub" },
  { name: "GITHUB_APP_CLIENT_SECRET", purpose: "Connect GitHub" },
  { name: "GITHUB_APP_SLUG", purpose: "install link and Connect GitHub" },
] as const;

export type GithubAppVariable = (typeof GITHUB_APP_VARIABLES)[number]["name"];

export const GITHUB_CALLBACK_PATH = "/api/github/callback";
export const GITHUB_SETUP_PATH = "/api/github/setup";
export const GITHUB_CONNECT_PATH = "/api/github/connect";

const SLUG = /^[a-z0-9-]{1,100}$/i;

const envSchema = z.object(
  Object.fromEntries(
    GITHUB_APP_VARIABLES.map(({ name }) => [name, z.string().optional()]),
  ) as Record<GithubAppVariable, z.ZodOptional<z.ZodString>>,
);

export interface GithubAppStatus {
  variables: { name: GithubAppVariable; purpose: string; set: boolean }[];
  pullRequests: boolean;
  connect: boolean;
  complete: boolean;
  slug: string | null;
}

export function githubAppStatus(env: Record<string, string | undefined>): GithubAppStatus {
  const parsed = envSchema.parse(env);
  const value = (name: GithubAppVariable) => parsed[name]?.trim() ?? "";
  const slug = SLUG.test(value("GITHUB_APP_SLUG")) ? value("GITHUB_APP_SLUG") : null;
  const variables = GITHUB_APP_VARIABLES.map(({ name, purpose }) => ({
    name,
    purpose,
    set: name === "GITHUB_APP_SLUG" ? slug !== null : value(name) !== "",
  }));
  const set = (name: GithubAppVariable) =>
    variables.some((entry) => entry.name === name && entry.set);
  const pullRequests = set("GITHUB_APP_ID") && set("GITHUB_APP_PRIVATE_KEY");
  const connect = set("GITHUB_APP_CLIENT_ID") && set("GITHUB_APP_CLIENT_SECRET") && slug !== null;
  return { variables, pullRequests, connect, complete: pullRequests && connect, slug };
}

export function isOperatorSetupVisible(env: { NODE_ENV?: string | undefined }): boolean {
  return env.NODE_ENV !== "production";
}
