export const PREVIEW_PREFIX = "delegate-preview-only-";

export function isPreview(value: string | undefined): boolean {
  return value?.startsWith(PREVIEW_PREFIX) === true;
}

function required(name: string, value: string | undefined): string {
  if (value === undefined || value.trim() === "") throw new Error(`${name} is not set`);
  return value;
}

export function authEnv(): { secret: string; githubId: string; githubSecret: string } {
  return {
    secret: required("AUTH_SECRET", process.env.AUTH_SECRET),
    githubId: process.env.AUTH_GITHUB_ID ?? "",
    githubSecret: process.env.AUTH_GITHUB_SECRET ?? "",
  };
}

export function databaseUrl(): string {
  return required("DATABASE_URL", process.env.DATABASE_URL);
}

export function stripeEnv(): { secretKey: string; publishableKey: string } {
  return {
    secretKey: required("STRIPE_SECRET_KEY", process.env.STRIPE_SECRET_KEY),
    publishableKey: process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY ?? "",
  };
}
