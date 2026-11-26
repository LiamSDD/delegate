const SITE_ORIGIN = "https://site.invalid";

export type Reference =
  | { kind: "empty" }
  | { kind: "fragment"; id: string }
  | { kind: "internal"; path: string; fragment: string | null }
  | { kind: "root-absolute"; value: string }
  | { kind: "protocol-relative"; host: string }
  | { kind: "external"; href: string; host: string; scheme: string }
  | { kind: "scheme"; scheme: string; value: string }
  | { kind: "malformed"; value: string };

export function normaliseUrl(value: string): string {
  let cleaned = "";
  for (const char of value) {
    const code = char.codePointAt(0) ?? 0;
    if (code === 0x09 || code === 0x0a || code === 0x0d) continue;
    cleaned += char;
  }
  let start = 0;
  let end = cleaned.length;
  while (start < end && cleaned.charCodeAt(start) <= 0x20) start += 1;
  while (end > start && cleaned.charCodeAt(end - 1) <= 0x20) end -= 1;
  return cleaned.slice(start, end);
}

export function schemeOf(value: string): string | null {
  return /^([a-zA-Z][a-zA-Z0-9+.-]*):/.exec(normaliseUrl(value))?.[1]?.toLowerCase() ?? null;
}

export function classifyReference(raw: string, fromFile: string): Reference {
  const value = normaliseUrl(raw);
  if (value === "") return { kind: "empty" };
  if (value.startsWith("#")) return { kind: "fragment", id: decodeSafe(value.slice(1)) };
  if (value.startsWith("//") || value.startsWith("\\\\") || value.startsWith("/\\")) {
    try {
      return {
        kind: "protocol-relative",
        host: new URL(`https:${value.replace(/\\/g, "/")}`).hostname,
      };
    } catch {
      return { kind: "malformed", value };
    }
  }
  const scheme = schemeOf(value);
  if (scheme === "http" || scheme === "https") {
    try {
      const url = new URL(value);
      return { kind: "external", href: url.href, host: url.hostname.toLowerCase(), scheme };
    } catch {
      return { kind: "malformed", value };
    }
  }
  if (scheme !== null) return { kind: "scheme", scheme, value };
  if (value.startsWith("/")) return { kind: "root-absolute", value };
  try {
    const url = new URL(value, `${SITE_ORIGIN}/${fromFile}`);
    if (url.origin !== SITE_ORIGIN) return { kind: "malformed", value };
    const path = decodeSafe(url.pathname.slice(1));
    const fragment = url.hash === "" ? null : decodeSafe(url.hash.slice(1));
    return { kind: "internal", path, fragment };
  } catch {
    return { kind: "malformed", value };
  }
}

function decodeSafe(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

export function resolveServedPath(path: string, served: ReadonlySet<string>): string | null {
  const candidates =
    path === "" || path.endsWith("/")
      ? [`${path}index.html`]
      : [path, `${path}/index.html`, `${path}.html`];
  for (const candidate of candidates) if (served.has(candidate)) return candidate;
  return null;
}

const HOST_IN_TEXT =
  /(?<![\p{L}\p{N}@._-])(?:https?:\/\/)?((?:[\p{L}\p{N}](?:[\p{L}\p{N}-]{0,62}[\p{L}\p{N}])?\.)+(?:[a-z]{2,24}|xn--[a-z0-9-]{2,59}))(?=$|[^\p{L}\p{N}-])/giu;

const NOT_HOST_SUFFIXES = new Set([
  "js",
  "ts",
  "css",
  "html",
  "json",
  "md",
  "png",
  "jpg",
  "csv",
  "txt",
  "py",
  "sh",
]);

export function hostsInText(text: string): string[] {
  if (!text.includes(".")) return [];
  const hosts: string[] = [];
  for (const match of text.normalize("NFKC").matchAll(HOST_IN_TEXT)) {
    const host = (match[1] ?? "").toLowerCase();
    const tld = host.slice(host.lastIndexOf(".") + 1);
    if (NOT_HOST_SUFFIXES.has(tld) && !match[0].includes("://")) continue;
    try {
      hosts.push(new URL(`https://${host}`).hostname);
    } catch {
      continue;
    }
  }
  return hosts;
}
