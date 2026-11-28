import { createHash } from "node:crypto";

export const SEED_USER = "seed";
export const SEED_EMAIL = `${SEED_USER}@example.test`;

export function seedPassword(secret: string, user: string = SEED_USER): string {
  return createHash("sha256").update(`${secret}:${user}-password`).digest("hex").slice(0, 24);
}

export const SEED_ITEMS = [
  { title: "Welcome to the preview", body: "Every row here is made up for the preview." },
  { title: "Invite a teammate", body: "Sign-in uses a seeded preview user." },
  { title: "Try the checkout", body: "Payments in the preview use a test stub." },
] as const;
