export type StudioLink =
  | { kind: "page"; pageId: string; anchor?: string }
  | { kind: "anchor"; anchor: string }
  | { kind: "external"; href: string; host: string }
  | { kind: "mailto"; href: string }
  | { kind: "tel"; href: string };

export type LinkRejection =
  | "empty"
  | "too_long"
  | "control_characters"
  | "scheme_not_allowed"
  | "malformed"
  | "credentials_in_url"
  | "ip_literal"
  | "port_not_allowed"
  | "local_host";

export type LinkResult = { ok: true; link: StudioLink } | { ok: false; reason: LinkRejection };

export const LINK_MAX_CHARS = 500;

const PAGE_REF = /^page:([a-z][a-z0-9-]{0,31})(?:#([a-z][a-z0-9-]{0,63}))?$/;
const ANCHOR_REF = /^#([a-z][a-z0-9-]{0,63})$/;
const MAILTO = /^mailto:[^\s@<>"']{1,64}@[a-z0-9.-]{1,190}\.[a-z]{2,24}$/i;
const TEL = /^tel:\+?[0-9][0-9 ().-]{3,24}$/;
const IPV4 = /^\d{1,3}(?:\.\d{1,3}){3}$/;
const NUMERIC_HOST = /^(?:0x[0-9a-f]+|\d+)$/i;
const LOCAL_SUFFIXES = [".localhost", ".local", ".internal", ".home.arpa"];

function hasControlCharacters(value: string): boolean {
  for (const char of value) {
    const code = char.codePointAt(0) ?? 0;
    if (code < 0x20 || code === 0x7f || (code >= 0x200b && code <= 0x200f) || code === 0xfeff)
      return true;
  }
  return false;
}

export function parseStudioLink(raw: string): LinkResult {
  const value = raw.trim();
  if (value === "") return { ok: false, reason: "empty" };
  if (value.length > LINK_MAX_CHARS) return { ok: false, reason: "too_long" };
  if (hasControlCharacters(value)) return { ok: false, reason: "control_characters" };

  const page = PAGE_REF.exec(value);
  if (page !== null) {
    const pageId = page[1] ?? "";
    const anchor = page[2];
    return {
      ok: true,
      link: anchor === undefined ? { kind: "page", pageId } : { kind: "page", pageId, anchor },
    };
  }
  const anchor = ANCHOR_REF.exec(value);
  if (anchor !== null) return { ok: true, link: { kind: "anchor", anchor: anchor[1] ?? "" } };
  if (/^mailto:/i.test(value))
    return MAILTO.test(value)
      ? { ok: true, link: { kind: "mailto", href: value } }
      : { ok: false, reason: "malformed" };
  if (/^tel:/i.test(value))
    return TEL.test(value)
      ? { ok: true, link: { kind: "tel", href: value } }
      : { ok: false, reason: "malformed" };
  if (!/^https:\/\//i.test(value)) return { ok: false, reason: "scheme_not_allowed" };

  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return { ok: false, reason: "malformed" };
  }
  if (url.protocol !== "https:") return { ok: false, reason: "scheme_not_allowed" };
  if (url.username !== "" || url.password !== "")
    return { ok: false, reason: "credentials_in_url" };
  if (url.port !== "" && url.port !== "443") return { ok: false, reason: "port_not_allowed" };
  const host = url.hostname.toLowerCase();
  if (host.startsWith("[") || IPV4.test(host) || NUMERIC_HOST.test(host))
    return { ok: false, reason: "ip_literal" };
  if (!host.includes(".") || host === "localhost" || LOCAL_SUFFIXES.some((s) => host.endsWith(s)))
    return { ok: false, reason: "local_host" };
  return { ok: true, link: { kind: "external", href: url.href, host } };
}

export function isAllowedStudioLink(raw: string): boolean {
  return parseStudioLink(raw).ok;
}
