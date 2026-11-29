import {
  createHash,
  randomBytes,
  scrypt as scryptCallback,
  timingSafeEqual,
  type ScryptOptions,
} from "node:crypto";

const N = 16_384;
const R = 8;
const P = 1;
const KEY_BYTES = 64;
const FORMAT = /^scrypt\$(\d+)\$(\d+)\$(\d+)\$([A-Za-z0-9_-]+)\$([A-Za-z0-9_-]+)$/;

function scrypt(
  password: string,
  salt: Buffer,
  keylen: number,
  options: ScryptOptions,
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scryptCallback(password, salt, keylen, options, (error, derived) => {
      if (error === null) resolve(derived);
      else reject(error);
    });
  });
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const derived = await scrypt(password.normalize("NFKC"), salt, KEY_BYTES, {
    N,
    r: R,
    p: P,
    maxmem: 64 * 1024 * 1024,
  });
  return [
    "scrypt",
    String(N),
    String(R),
    String(P),
    salt.toString("base64url"),
    derived.toString("base64url"),
  ].join("$");
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const match = FORMAT.exec(stored);
  if (match === null) return false;
  const [, n, r, p, salt, hash] = match;
  const expected = Buffer.from(hash ?? "", "base64url");
  const cost = Number(n);
  if (cost > 1_048_576 || expected.length === 0) return false;
  const derived = await scrypt(
    password.normalize("NFKC"),
    Buffer.from(salt ?? "", "base64url"),
    expected.length,
    { N: cost, r: Number(r), p: Number(p), maxmem: 256 * 1024 * 1024 },
  );
  return derived.length === expected.length && timingSafeEqual(derived, expected);
}

export const DUMMY_PASSWORD_HASH = [
  "scrypt",
  "16384",
  "8",
  "1",
  "A".repeat(22),
  "A".repeat(86),
].join("$");

export const APP_SESSION_PREFIX = "das_" as const;
export const APP_RESET_PREFIX = "dar_" as const;

export function newOpaqueToken(prefix: string): { token: string; hash: string } {
  const token = `${prefix}${randomBytes(32).toString("base64url")}`;
  return { token, hash: tokenHash(token) };
}

export function tokenHash(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}
