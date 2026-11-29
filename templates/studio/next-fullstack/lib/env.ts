export const PREVIEW_PREFIX = "delegate-preview-only-";

export function isPreview(value: string | undefined | null): boolean {
  return value?.startsWith(PREVIEW_PREFIX) === true;
}

function optional(value: string | undefined): string | null {
  return value === undefined || value.trim() === "" ? null : value;
}

function required(name: string, value: string | undefined): string {
  const present = optional(value);
  if (present === null) throw new Error(`${name} is not set`);
  return present;
}

export function authEnv(): {
  secret: string;
  githubId: string | null;
  githubSecret: string | null;
} {
  return {
    secret: required("AUTH_SECRET", process.env.AUTH_SECRET),
    githubId: optional(process.env.AUTH_GITHUB_ID),
    githubSecret: optional(process.env.AUTH_GITHUB_SECRET),
  };
}

export function databaseUrl(): string | null {
  return optional(process.env.DATABASE_URL);
}

export function stripeEnv(): { secretKey: string | null; publishableKey: string } {
  return {
    secretKey: optional(process.env.STRIPE_SECRET_KEY),
    publishableKey: process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY ?? "",
  };
}
