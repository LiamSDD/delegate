import { type ProjectFile } from "@delegate/studio";
import { sha256Hex } from "@delegate/studio/node";

export interface FileFingerprint {
  sha256: string;
  bytes: number;
}

const CACHE_ENTRIES = 64;
const CACHED_FROM_CHARS = 4096;
const caches: Record<ProjectFile["encoding"], Map<string, FileFingerprint>> = {
  utf8: new Map(),
  base64: new Map(),
};

function compute(file: ProjectFile): FileFingerprint {
  if (file.encoding === "utf8")
    return { sha256: sha256Hex(file.content), bytes: Buffer.byteLength(file.content, "utf8") };
  const bytes = Buffer.from(file.content, "base64");
  return { sha256: sha256Hex(bytes), bytes: bytes.byteLength };
}

export function fingerprint(file: ProjectFile): FileFingerprint {
  if (file.content.length < CACHED_FROM_CHARS) return compute(file);
  const cache = caches[file.encoding];
  const cached = cache.get(file.content);
  if (cached !== undefined) return cached;
  const value = compute(file);
  if (cache.size >= CACHE_ENTRIES) {
    const oldest = cache.keys().next();
    if (oldest.done !== true) cache.delete(oldest.value);
  }
  cache.set(file.content, value);
  return value;
}
