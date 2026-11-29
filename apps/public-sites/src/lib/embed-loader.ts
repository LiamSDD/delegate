import { EMBED_COPY, EMBED_LIMITS, PUBLIC_ORIGIN_HEADERS } from "@delegate/studio";

import { originOf } from "./handlers";
import { textResponse } from "./site";

export const EMBED_DEFAULT_HEIGHT = 480;
export const EMBED_LOADER_CACHE = "public, max-age=300";

const STATIC_SANDBOX = "allow-scripts";
const DEPLOYMENT_SANDBOX = "allow-scripts allow-forms allow-same-origin allow-popups";
const RESIZE_TYPE = "delegate-embed:resize";
const MOUNTED_ATTRIBUTE = "data-delegate-embed-mounted";
const BOX_ATTRIBUTE = "data-delegate-embed";
const UUID_SOURCE = "^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$";
const PLAIN_ORIGIN =
  /^(?:https:\/\/[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*|http:\/\/(?:localhost|127\.0\.0\.1))(?::\d{1,5})?$/;

const literal = (value: string | number): string => JSON.stringify(value);

export function embedLoaderScript(publicOrigin: string): string {
  if (!PLAIN_ORIGIN.test(publicOrigin)) throw new Error("The public origin is not a plain origin");
  return `(function () {
  "use strict";
  var ORIGIN = ${literal(publicOrigin)};
  var UUID = new RegExp(${literal(UUID_SOURCE)});
  var RESIZE = ${literal(RESIZE_TYPE)};
  var MIN_HEIGHT = ${literal(EMBED_LIMITS.minHeight)};
  var MAX_HEIGHT = ${literal(EMBED_LIMITS.maxHeight)};
  var START_HEIGHT = ${literal(EMBED_DEFAULT_HEIGHT)};
  var TITLE = ${literal(EMBED_COPY.frameTitle)};
  var NOT_ALLOWED = ${literal(EMBED_COPY.notAllowed)};
  var UNAVAILABLE = ${literal(EMBED_COPY.unavailable)};
  var STATIC_SANDBOX = ${literal(STATIC_SANDBOX)};
  var DEPLOYMENT_SANDBOX = ${literal(DEPLOYMENT_SANDBOX)};
  var MOUNTED = ${literal(MOUNTED_ATTRIBUTE)};
  var BOX = ${literal(BOX_ATTRIBUTE)};
  var LOADER = ORIGIN + "/embed.js";
  var own = Object.prototype.hasOwnProperty;

  function clamp(height) {
    return Math.min(MAX_HEIGHT, Math.max(MIN_HEIGHT, Math.round(height)));
  }

  function readHeight(data, id) {
    if (data === null || typeof data !== "object" || Array.isArray(data)) return null;
    if (Object.keys(data).length !== 3) return null;
    if (!own.call(data, "type") || !own.call(data, "embedId") || !own.call(data, "height")) return null;
    if (data.type !== RESIZE || data.embedId !== id) return null;
    if (typeof data.height !== "number" || !isFinite(data.height)) return null;
    return clamp(data.height);
  }

  function readMeta(body, id) {
    if (body === null || typeof body !== "object") return null;
    var origins = body.origins;
    if (!Array.isArray(origins) || origins.length === 0) return null;
    for (var i = 0; i < origins.length; i += 1) if (typeof origins[i] !== "string") return null;
    if (body.kind === "static")
      return { kind: "static", src: ORIGIN + "/e/" + id + "/", origin: "null", origins: origins };
    if (body.kind !== "deployment" || typeof body.src !== "string") return null;
    var url;
    try {
      url = new URL(body.src);
    } catch (error) {
      return null;
    }
    if (url.protocol !== "https:") return null;
    return { kind: "deployment", src: url.href, origin: url.origin, origins: origins };
  }

  function notice(box, text) {
    box.textContent = text;
    box.setAttribute("role", "note");
    box.style.boxSizing = "border-box";
    box.style.minHeight = MIN_HEIGHT + "px";
    box.style.display = "flex";
    box.style.alignItems = "center";
    box.style.justifyContent = "center";
    box.style.padding = "16px";
    box.style.border = "1px solid rgba(127, 127, 127, 0.25)";
    box.style.borderRadius = "10px";
    box.style.font = '14px/20px ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif';
    box.style.color = "inherit";
  }

  function frame(box, id, meta) {
    var element = document.createElement("iframe");
    element.setAttribute("src", meta.src);
    element.setAttribute("sandbox", meta.kind === "static" ? STATIC_SANDBOX : DEPLOYMENT_SANDBOX);
    element.setAttribute("loading", "lazy");
    element.setAttribute("title", TITLE);
    if (meta.kind === "static") element.setAttribute("referrerpolicy", "no-referrer");
    element.style.display = "block";
    element.style.width = "100%";
    element.style.border = "0";
    element.style.height = START_HEIGHT + "px";
    window.addEventListener("message", function (event) {
      if (event.source !== element.contentWindow || event.source === null) return;
      if (event.origin !== meta.origin) return;
      var height = readHeight(event.data, id);
      if (height !== null) element.style.height = height + "px";
    });
    box.appendChild(element);
  }

  function place(script, box) {
    var parent = script.parentNode;
    if (parent && parent !== document.head) parent.insertBefore(box, script.nextSibling);
    else (document.body || document.documentElement).appendChild(box);
  }

  function mount(script) {
    if (script.getAttribute(MOUNTED) !== null) return;
    if (typeof script.src !== "string" || script.src.split(/[?#]/)[0] !== LOADER) return;
    script.setAttribute(MOUNTED, "");
    var id = script.getAttribute("data-embed") || "";
    if (!UUID.test(id)) return;
    var box = document.createElement("div");
    box.setAttribute(BOX, id);
    box.style.width = "100%";
    place(script, box);
    fetch(ORIGIN + "/e/" + id + "/meta.json", { credentials: "omit", referrerPolicy: "no-referrer" })
      .then(function (response) {
        return response.ok ? response.json() : null;
      })
      .then(
        function (body) {
          var meta = readMeta(body, id);
          if (meta === null) return notice(box, UNAVAILABLE);
          if (meta.origins.indexOf(window.location.origin) === -1) return notice(box, NOT_ALLOWED);
          frame(box, id, meta);
        },
        function () {
          notice(box, UNAVAILABLE);
        }
      );
  }

  var scripts = document.querySelectorAll("script[data-embed]");
  for (var index = 0; index < scripts.length; index += 1) mount(scripts[index]);
})();
`;
}

export function handleEmbedLoader(request: Request): Response {
  let script: string;
  try {
    script = embedLoaderScript(originOf(request));
  } catch {
    return textResponse("This address cannot serve the embed loader.\n", 400);
  }
  return new Response(script, {
    status: 200,
    headers: {
      ...PUBLIC_ORIGIN_HEADERS,
      "Content-Type": "text/javascript; charset=utf-8",
      "Cross-Origin-Resource-Policy": "cross-origin",
      "Cache-Control": EMBED_LOADER_CACHE,
    },
  });
}
