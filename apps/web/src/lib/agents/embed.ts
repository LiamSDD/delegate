const HOST_PATTERN = /^[a-z0-9.-]+(?::\d{1,5})?$/i;
const LOCAL_HOST = /^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i;
const FALLBACK_ORIGIN = "http://localhost:3000";

export const EMBED_CLOSE_MESSAGE = "delegate:close";

export function embedSnippet(origin: string, assistantId: string): string {
  return `<script src="${origin}/widget.js" data-assistant="${assistantId}" async></script>`;
}

export const EMBED_THEMES = ["auto", "light", "dark"] as const;
export type EmbedTheme = (typeof EMBED_THEMES)[number];
export const EMBED_POSITIONS = ["right", "left"] as const;
export type EmbedPosition = (typeof EMBED_POSITIONS)[number];
export const ACCENT_PATTERN = /^#[0-9a-f]{6}$/i;

export interface EmbedLook {
  theme: EmbedTheme;
  accent: string | null;
  position: EmbedPosition;
}

export const DEFAULT_EMBED_LOOK: EmbedLook = { theme: "auto", accent: null, position: "right" };

export function agentEmbedSnippet(
  origin: string,
  agentId: string,
  look: EmbedLook = DEFAULT_EMBED_LOOK,
): string {
  const attributes = [
    `src="${origin}/widget.js"`,
    `data-agent="${agentId}"`,
    look.theme === "auto" ? "" : `data-theme="${look.theme}"`,
    look.accent === null || !ACCENT_PATTERN.test(look.accent)
      ? ""
      : `data-accent="${look.accent.toLowerCase()}"`,
    look.position === "right" ? "" : `data-position="${look.position}"`,
    "async",
  ].filter((part) => part !== "");
  return `<script ${attributes.join(" ")}></script>`;
}

export function agentShareUrl(origin: string, agentId: string): string {
  return `${origin}/embed/${agentId}`;
}

export function readEmbedLook(params: Record<string, string | string[] | undefined>): EmbedLook {
  const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);
  const theme = first(params.theme);
  const accent = first(params.accent);
  const position = first(params.position);
  return {
    theme: theme === "light" || theme === "dark" ? theme : "auto",
    accent: accent !== undefined && ACCENT_PATTERN.test(accent) ? accent.toLowerCase() : null,
    position: position === "left" ? "left" : "right",
  };
}

export function readableOn(accent: string): string {
  const value = Number.parseInt(accent.slice(1), 16);
  const channel = (shift: number) => {
    const c = ((value >> shift) & 255) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  const luminance = 0.2126 * channel(16) + 0.7152 * channel(8) + 0.0722 * channel(0);
  return luminance > 0.4 ? "#111111" : "#ffffff";
}

export function requestOrigin(headers: Headers): string {
  const host = (headers.get("x-forwarded-host") ?? headers.get("host") ?? "").split(",")[0]?.trim();
  if (host === undefined || !HOST_PATTERN.test(host)) return FALLBACK_ORIGIN;
  const forwarded = headers.get("x-forwarded-proto")?.split(",")[0]?.trim();
  const proto =
    forwarded === "http" || forwarded === "https"
      ? forwarded
      : LOCAL_HOST.test(host)
        ? "http"
        : "https";
  return `${proto}://${host}`;
}

export function isEmbedPath(pathname: string): boolean {
  return /^\/embed\/[^/]+\/?$/.test(pathname);
}

export function widgetScript(): string {
  return `(function () {
  "use strict";
  var script = document.currentScript;
  if (!script || !script.src) return;
  var agent = script.getAttribute("data-agent") || "";
  var id = agent || script.getAttribute("data-assistant") || "";
  if (!/^[0-9a-f-]{36}$/i.test(id)) return;
  var origin = new URL(script.src).origin;
  if (document.getElementById("delegate-widget-" + id)) return;

  var theme = script.getAttribute("data-theme");
  if (theme !== "light" && theme !== "dark") theme = "auto";
  var accent = script.getAttribute("data-accent") || "";
  if (!/^#[0-9a-f]{6}$/i.test(accent)) accent = "";
  var left = script.getAttribute("data-position") === "left";
  var label = (script.getAttribute("data-label") || "").slice(0, 60);
  var dark = theme === "dark" || (theme === "auto" && window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches);

  var root = document.createElement("div");
  root.id = "delegate-widget-" + id;
  Object.assign(root.style, {
    position: "fixed", bottom: "16px", zIndex: "2147483000",
    display: "flex", flexDirection: "column", alignItems: left ? "flex-start" : "flex-end", gap: "12px",
    font: '14px/20px ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif'
  });
  root.style[left ? "left" : "right"] = "16px";

  var query = "?widget=1";
  if (theme !== "auto") query += "&theme=" + theme;
  if (accent) query += "&accent=" + encodeURIComponent(accent.toLowerCase());
  if (left) query += "&position=left";

  var frame = document.createElement("iframe");
  frame.src = origin + "/embed/" + id + query;
  frame.title = label || "Assistant";
  frame.setAttribute("referrerpolicy", "strict-origin");
  frame.setAttribute("sandbox", "allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox");
  frame.hidden = true;
  Object.assign(frame.style, {
    width: "min(380px, calc(100vw - 32px))", height: "min(600px, calc(100vh - 96px))",
    border: dark ? "1px solid #26262a" : "1px solid #e8e8ea", borderRadius: "12px",
    boxShadow: dark
      ? "0 2px 8px rgba(0,0,0,0.5), 0 24px 56px -12px rgba(0,0,0,0.8)"
      : "0 2px 8px rgba(10,10,11,0.05), 0 24px 56px -12px rgba(10,10,11,0.22)",
    background: dark ? "#151517" : "#ffffff", colorScheme: "normal"
  });

  var button = document.createElement("button");
  button.type = "button";
  button.setAttribute("aria-label", label ? "Open " + label : "Open assistant");
  button.setAttribute("aria-expanded", "false");
  Object.assign(button.style, {
    width: "48px", height: "48px", padding: "0", borderRadius: "999px", cursor: "pointer",
    border: dark ? "1px solid rgba(10,10,11,0.14)" : "1px solid rgba(255,255,255,0.14)",
    background: accent || (dark ? "#f4f4f5" : "#18181b"), color: dark ? "#0a0a0b" : "#fafafa",
    display: "flex", alignItems: "center", justifyContent: "center",
    boxShadow: dark
      ? "0 1px 2px rgba(0,0,0,0.3), 0 8px 20px -6px rgba(0,0,0,0.45)"
      : "inset 0 1px 0 rgba(255,255,255,0.14), 0 1px 2px rgba(10,10,11,0.12), 0 8px 20px -6px rgba(10,10,11,0.32)"
  });
  if (accent) {
    var rgb = parseInt(accent.slice(1), 16);
    var lum = (0.299 * ((rgb >> 16) & 255) + 0.587 * ((rgb >> 8) & 255) + 0.114 * (rgb & 255)) / 255;
    button.style.color = lum > 0.6 ? "#111" : "#fff";
  }
  var ns = "http://www.w3.org/2000/svg";
  var icon = document.createElementNS(ns, "svg");
  icon.setAttribute("viewBox", "0 0 24 24");
  icon.setAttribute("width", "20");
  icon.setAttribute("height", "20");
  icon.setAttribute("aria-hidden", "true");
  var path = document.createElementNS(ns, "path");
  path.setAttribute("fill", "none");
  path.setAttribute("stroke", "currentColor");
  path.setAttribute("stroke-width", "2");
  path.setAttribute("stroke-linecap", "round");
  path.setAttribute("stroke-linejoin", "round");
  path.setAttribute("d", "M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z");
  icon.appendChild(path);
  button.appendChild(icon);

  function setOpen(open) {
    frame.hidden = !open;
    button.setAttribute("aria-expanded", open ? "true" : "false");
    button.setAttribute("aria-label", (open ? "Close " : "Open ") + (label || "assistant"));
    if (open) frame.focus();
  }
  button.addEventListener("click", function () { setOpen(frame.hidden); });
  document.addEventListener("keydown", function (event) {
    if (event.key === "Escape" && !frame.hidden) { setOpen(false); button.focus(); }
  });
  window.addEventListener("message", function (event) {
    if (event.origin !== origin || event.source !== frame.contentWindow) return;
    if (event.data && event.data.type === "${EMBED_CLOSE_MESSAGE}") { setOpen(false); button.focus(); }
  });

  root.appendChild(frame);
  root.appendChild(button);
  function mount() { (document.body || document.documentElement).appendChild(root); }
  if (document.body) mount(); else document.addEventListener("DOMContentLoaded", mount);
})();
`;
}
