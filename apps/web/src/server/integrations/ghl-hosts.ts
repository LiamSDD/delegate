export const GHL_RESUME_HOSTS = ["services.leadconnectorhq.com", "rest.gohighlevel.com"] as const;
export const GHL_RESUME_ATTEMPTS = 3;
export const GHL_RESUME_RETRY_DELAYS_MS = [2_000, 10_000] as const;
export const GHL_REPLY_MAX_CHARS = 4_000;

export type GhlResumeCheck =
  { ok: true; url: URL } | { ok: false; host: string | null; reason: string };

export function checkGhlResumeUrl(raw: string): GhlResumeCheck {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return { ok: false, host: null, reason: "The resume URL is not a URL." };
  }
  const host = url.hostname.toLowerCase();
  const known: readonly string[] = GHL_RESUME_HOSTS;
  if (url.protocol !== "https:")
    return { ok: false, host, reason: "The resume URL must use https." };
  if (!known.includes(host))
    return { ok: false, host, reason: "The resume URL must be on a HighLevel host." };
  if (url.username !== "" || url.password !== "")
    return { ok: false, host, reason: "The resume URL must not carry a user name or password." };
  if (url.port !== "")
    return { ok: false, host, reason: "The resume URL must use the default https port." };
  if (url.search !== "" || url.hash !== "")
    return {
      ok: false,
      host,
      reason: "The resume URL must not carry a query or fragment, which could hold a credential.",
    };
  return { ok: true, url };
}
