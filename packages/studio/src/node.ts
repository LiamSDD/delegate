import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

import { AI_KEY_PREFIX } from "./ai";
import { type StudioStepId } from "./ids";
import { type UnitKind } from "./mission";
import { type UnitResult } from "./mission";
import { canonicalJson } from "./ops";
import { type PreviewTokens, type ScaffoldInput, type ScaffoldResult } from "./ports";
import { quotaAddress } from "./quota";
import { type ProjectSpec } from "./spec";
import { PreviewClaimsSchema, servedFiles, type FileEntry, type PreviewClaims } from "./version";

export function sha256Hex(input: string | Uint8Array): string {
  return createHash("sha256").update(input).digest("hex");
}

export function specHash(spec: ProjectSpec): string {
  return sha256Hex(canonicalJson(spec));
}

type HashedFile = Pick<FileEntry, "path" | "sha256">;

function hashOfFiles(files: readonly HashedFile[]): string {
  const lines = [...files]
    .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
    .map((file) => `${file.sha256}  ${file.path}`);
  return sha256Hex(lines.join("\n"));
}

export function outputHash(files: readonly HashedFile[]): string {
  return hashOfFiles(servedFiles(files));
}

export function exportHash(files: readonly HashedFile[]): string {
  return hashOfFiles(files);
}

export function embedOutputHash(files: readonly HashedFile[]): string {
  return hashOfFiles(files);
}

export function codeSourceHash(files: readonly HashedFile[]): string {
  return hashOfFiles(files);
}

export function codeFile(
  path: string,
  content: string,
): { path: string; content: string; sha256: string; bytes: number } {
  return { path, content, sha256: sha256Hex(content), bytes: Buffer.byteLength(content, "utf8") };
}

export function scaffoldUnit(
  input: Pick<ScaffoldInput, "projectId" | "brief" | "archetype">,
  result: ScaffoldResult,
): UnitResult {
  const inputHash = sha256Hex(
    canonicalJson({
      projectId: input.projectId,
      brief: input.brief,
      archetype: input.archetype ?? null,
    }),
  );
  return {
    unitId: unitId({ step: "brief", kind: "scaffold", inputHash, promptVersion: 0 }),
    step: "brief",
    kind: "scaffold",
    source: "default",
    attempts: 0,
    modelsTried: 0,
    failures: [],
    ops: result.ops,
    brief: result.brief,
  };
}

export function unitId(input: {
  step: StudioStepId;
  kind: UnitKind;
  target?: { pageId: string; blockId?: string };
  inputHash: string;
  promptVersion: number;
}): string {
  const target =
    input.target === undefined ? "" : `${input.target.pageId}/${input.target.blockId ?? ""}`;
  const digest = sha256Hex(
    [input.step, input.kind, target, input.inputHash, String(input.promptVersion)].join("\n"),
  );
  return `u_${digest.slice(0, 24)}`;
}

export function publicationSlug(): string {
  return randomBytes(16).toString("base64url");
}

export function newAiKey(): { key: string; prefix: string; keyHash: string } {
  const lookup = randomBytes(6).toString("base64url");
  const secret = randomBytes(24).toString("base64url");
  const prefix = `${AI_KEY_PREFIX}${lookup}`;
  const key = `${prefix}_${secret}`;
  return { key, prefix, keyHash: sha256Hex(key) };
}

export function aiKeyLookup(key: string): { prefix: string; keyHash: string } {
  return { prefix: key.slice(0, AI_KEY_PREFIX.length + 8), keyHash: sha256Hex(key) };
}

export function reporterHash(secret: string, slug: string, ip: string): string {
  return createHmac("sha256", secret)
    .update(`studio-report\n${slug}\n${quotaAddress(ip)}`)
    .digest("hex");
}

const PREVIEW_KEY_CONTEXT = "delegate-studio-preview-v1";

export function createPreviewTokens(secret: string): PreviewTokens {
  if (secret.length < 16) throw new Error("The preview token secret is too short");
  const key = createHmac("sha256", secret).update(PREVIEW_KEY_CONTEXT).digest();
  const mac = (body: string) => createHmac("sha256", key).update(body).digest();
  return {
    sign(claims: PreviewClaims): string {
      const body = Buffer.from(JSON.stringify(PreviewClaimsSchema.parse(claims))).toString(
        "base64url",
      );
      return `v1.${body}.${mac(body).toString("base64url")}`;
    },
    verify(token: string, now: Date): PreviewClaims | null {
      const [version, body, signature, ...rest] = token.split(".");
      if (version !== "v1" || body === undefined || signature === undefined || rest.length > 0)
        return null;
      const given = Buffer.from(signature, "base64url");
      const expected = mac(body);
      if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
      let decoded: unknown;
      try {
        decoded = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
      } catch {
        return null;
      }
      const claims = PreviewClaimsSchema.safeParse(decoded);
      if (!claims.success || claims.data.expiresAt * 1_000 <= now.getTime()) return null;
      return claims.data;
    },
  };
}
