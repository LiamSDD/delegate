import {
  PUBLIC_LINK_LIMITS,
  PUBLIC_ORIGIN_HEADERS,
  PUBLIC_ROBOTS_TXT,
  REPORT_REASONS,
  STUDIO_PUBLIC_COPY,
  hostedBasePath,
  type ReportReason,
} from "@delegate/studio";

export const SHELL_TITLE = "User-generated page · made with Delegate";

export const SHELL_CSP = [
  "default-src 'none'",
  "style-src 'self'",
  "img-src 'self' data:",
  "frame-src 'self'",
  "form-action 'self'",
  "base-uri 'none'",
  "object-src 'none'",
  "script-src 'none'",
  "frame-ancestors 'none'",
].join("; ");

export const SHELL_PERMISSIONS =
  "accelerometer=(), camera=(), clipboard-read=(), display-capture=(), geolocation=(), gyroscope=(), microphone=(), payment=(), publickey-credentials-get=(), usb=()";

export const CDN_CACHE = `public, max-age=0, s-maxage=${String(PUBLIC_LINK_LIMITS.cdnSeconds)}`;

export const REASON_LABELS: Readonly<Record<ReportReason, string>> = {
  phishing: "It asks for passwords or payment details",
  scam: "It is a scam",
  malware: "It tries to install something",
  impersonation: "It pretends to be someone else",
  illegal: "It is illegal content",
  other: "Something else",
};

export const REPORT_NOTICES = {
  recorded:
    "Thank you. Your report was recorded. Pages are taken down after reports from three different visitors.",
  seen: "You have already reported this page. Thank you.",
  limited: "You have sent as many reports as one day allows. Thank you for helping.",
  invalid: "The report could not be read. Choose a reason and try again.",
} as const;
export type ReportNotice = keyof typeof REPORT_NOTICES;

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function baseHeaders(extra: Record<string, string> = {}): Headers {
  return new Headers({ ...PUBLIC_ORIGIN_HEADERS, ...extra });
}

export function htmlResponse(
  html: string,
  init: { status?: number; cache?: string; csp?: string } = {},
): Response {
  return new Response(html, {
    status: init.status ?? 200,
    headers: baseHeaders({
      "Content-Type": "text/html; charset=utf-8",
      "Content-Security-Policy": init.csp ?? SHELL_CSP,
      "Permissions-Policy": SHELL_PERMISSIONS,
      "X-Frame-Options": "DENY",
      "Cache-Control": init.cache ?? "no-store",
    }),
  });
}

export function textResponse(text: string, status: number, cache = "no-store"): Response {
  return new Response(text, {
    status,
    headers: baseHeaders({
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": cache,
    }),
  });
}

export function robotsResponse(): Response {
  return textResponse(PUBLIC_ROBOTS_TXT, 200, "public, max-age=3600");
}

function page(body: string): string {
  return [
    "<!doctype html>",
    '<html lang="en"><head><meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    '<meta name="robots" content="noindex, nofollow, noarchive, nosnippet">',
    '<meta name="referrer" content="no-referrer">',
    `<title>${escapeHtml(SHELL_TITLE)}</title>`,
    '<link rel="stylesheet" href="/shell.css">',
    "</head><body>",
    body,
    "</body></html>",
  ].join("");
}

export function hoursLeft(expiresAt: string, now: Date): string {
  const minutes = Math.max(0, Math.floor((Date.parse(expiresAt) - now.getTime()) / 60_000));
  if (minutes >= 60) return `${String(Math.floor(minutes / 60))} h ${String(minutes % 60)} min`;
  return `${String(Math.max(1, minutes))} min`;
}

export function shellHtml(input: {
  slug: string;
  expiresAt: string;
  now: Date;
  notice: ReportNotice | null;
}): string {
  const reasons = REPORT_REASONS.map(
    (reason) => `<option value="${reason}">${escapeHtml(REASON_LABELS[reason])}</option>`,
  ).join("");
  const notice =
    input.notice === null
      ? ""
      : `<p class="notice" role="status">${escapeHtml(REPORT_NOTICES[input.notice])}</p>`;
  return page(
    [
      '<header class="ugc" role="banner" aria-label="About this page">',
      `<p class="ugc-text"><strong>${escapeHtml(STUDIO_PUBLIC_COPY.banner)}</strong></p>`,
      `<p class="ugc-meta">${escapeHtml(STUDIO_PUBLIC_COPY.expiry)} <span>Deleted in ${escapeHtml(hoursLeft(input.expiresAt, input.now))}.</span></p>`,
      '<details class="report"><summary>',
      escapeHtml(STUDIO_PUBLIC_COPY.report),
      "</summary>",
      `<form method="post" action="/r/${escapeHtml(input.slug)}">`,
      '<label for="reason">What is wrong with it?</label>',
      `<select id="reason" name="reason" required>${reasons}</select>`,
      '<label for="note">Anything else (optional)</label>',
      '<textarea id="note" name="note" maxlength="500" rows="3"></textarea>',
      '<button type="submit">Send report</button>',
      "</form></details>",
      notice,
      "</header>",
      `<main class="frame"><iframe src="${escapeHtml(hostedBasePath(input.slug))}" sandbox="allow-scripts" referrerpolicy="no-referrer" loading="eager" title="The user-generated page"></iframe></main>`,
    ].join(""),
  );
}

export function goneHtml(): string {
  return page(
    [
      '<main class="plain">',
      "<h1>This page is not available</h1>",
      `<p>It expired, was removed by its author, or was taken down after reports. Pages here last at most ${String(PUBLIC_LINK_LIMITS.guestHours)} hours.</p>`,
      "</main>",
    ].join(""),
  );
}

export function homeHtml(): string {
  return page(
    [
      '<main class="plain">',
      "<h1>User pages made with Delegate</h1>",
      `<p>This address hosts pages that visitors of Delegate built with its kit and chose to publish. Each page lives for at most ${String(PUBLIC_LINK_LIMITS.guestHours)} hours, carries a banner saying it is user-generated, and is hidden from search engines.</p>`,
      "<p>Delegate did not write or check what these pages say. Never enter a password or payment details on a page here.</p>",
      "<p>Every page has a report button. Pages reported by three different visitors are taken down.</p>",
      "</main>",
    ].join(""),
  );
}

export const SHELL_CSS = `:root{color-scheme:light dark;--bg:#ffffff;--fg:#18181b;--muted:#55575e;--line:#e7e7e4;--warn-bg:#f9efdf;--warn-fg:#8f5400;--accent:#2f5bd6;--accent-fg:#ffffff;--focus:#2f5bd6}
@media (prefers-color-scheme:dark){:root{--bg:#0e0e10;--fg:#ececee;--muted:#a3a4aa;--line:#28282c;--warn-bg:#2b2213;--warn-fg:#e8a33d;--accent:#86a5ff;--accent-fg:#0a1124;--focus:#86a5ff}}
*{box-sizing:border-box}html,body{margin:0;height:100%}
body{display:flex;flex-direction:column;background:var(--bg);color:var(--fg);font:14px/20px ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;-webkit-font-smoothing:antialiased}
.ugc{position:sticky;top:0;z-index:1;flex:none;padding:8px 16px;background:var(--warn-bg);color:var(--warn-fg);border-bottom:1px solid var(--line)}
.ugc p{margin:0}.ugc-meta{font-size:13px;line-height:18px;margin-top:2px}
.report{margin-top:4px;font-size:13px;line-height:18px}.report summary{cursor:pointer;width:max-content;text-decoration:underline;text-underline-offset:3px}
.report form{display:grid;gap:8px;max-width:28rem;margin-top:8px;padding:12px;border:1px solid var(--line);border-radius:10px;background:var(--bg);color:var(--fg)}
.report label{font-weight:500}
.report select,.report textarea{width:100%;height:36px;padding:0 12px;font:inherit;font-size:14px;color:var(--fg);background:var(--bg);border:1px solid var(--line);border-radius:8px}
.report textarea{height:auto;min-height:72px;padding:8px 12px;resize:vertical}
.report button{width:max-content;height:32px;padding:0 12px;font:inherit;font-weight:500;color:var(--accent-fg);background:var(--accent);border:0;border-radius:8px;cursor:pointer}
.report button:hover{opacity:.9}
:focus-visible{outline:2px solid var(--focus);outline-offset:2px}
.notice{margin-top:4px;font-size:13px;line-height:18px}
.frame{flex:1;display:flex;min-height:0}.frame iframe{flex:1;width:100%;border:0;background:#fff}
.plain{width:100%;max-width:40rem;margin:0 auto;padding:64px 16px}.plain h1{margin:0 0 12px;font:400 32px/38px ui-serif,Georgia,"Times New Roman",serif;letter-spacing:-0.02em}.plain p{margin:0 0 12px;color:var(--muted)}
`;

export function cssResponse(): Response {
  return new Response(SHELL_CSS, {
    status: 200,
    headers: baseHeaders({
      "Content-Type": "text/css; charset=utf-8",
      "Cache-Control": "public, max-age=3600",
    }),
  });
}
