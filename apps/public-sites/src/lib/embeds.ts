import {
  analyticsPath,
  contentPath,
  decideContentRequest,
  EMBED_COPY,
  embedBasePath,
  EmbedMetaSchema,
  PUBLIC_ORIGIN_HEADERS,
  studioContentHeaders,
} from "@delegate/studio";
import { sha256Hex } from "@delegate/studio/node";
import { z } from "zod";

import { clientAddress, guarded, originOf, type SiteDeps } from "./handlers";
import { CDN_CACHE, textResponse } from "./site";

const gone = () => textResponse(EMBED_COPY.revoked, 404);

export const EMBED_META_PATH = "meta.json";

function metaResponse(request: Request, status: number, body: unknown, cache: string): Response {
  return new Response(request.method === "HEAD" ? null : JSON.stringify(body), {
    status,
    headers: {
      ...PUBLIC_ORIGIN_HEADERS,
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": cache,
      "Access-Control-Allow-Origin": "*",
      "Cross-Origin-Resource-Policy": "cross-origin",
    },
  });
}

async function handleEmbedMeta(
  request: Request,
  embedId: string,
  deps: SiteDeps,
): Promise<Response> {
  if (request.method !== "GET" && request.method !== "HEAD")
    return metaResponse(request, 405, { error: "method" }, "no-store");
  const missing = () => metaResponse(request, 404, { error: "not_available" }, "no-store");
  if (!z.uuid().safeParse(embedId).success) return missing();
  const embed = await deps.reader().resolveEmbed(embedId);
  if (embed === null) return missing();
  const src =
    embed.kind === "static"
      ? embed.outputHash === null
        ? null
        : `${originOf(request)}${embedBasePath(embedId)}`
      : embed.deploymentUrl;
  const meta = EmbedMetaSchema.safeParse({ kind: embed.kind, src, origins: embed.origins });
  if (!meta.success) return missing();
  return metaResponse(request, 200, meta.data, CDN_CACHE);
}

export function handleEmbedContent(
  request: Request,
  embedId: string,
  segments: readonly string[] | undefined,
  deps: SiteDeps,
): Promise<Response> {
  return guarded(async () => {
    if (segments?.length === 1 && segments[0] === EMBED_META_PATH)
      return handleEmbedMeta(request, embedId, deps);
    if (!z.uuid().safeParse(embedId).success) return gone();
    const path = contentPath(segments);
    const decision = decideContentRequest({
      method: request.method,
      secFetchDest: request.headers.get("sec-fetch-dest"),
      path,
    });
    if (!decision.serve) {
      if (decision.reason === "method") return textResponse("Not found.\n", 405);
      if (decision.reason === "bad_path") return textResponse("Not found.\n", 404);
      return textResponse(
        "This content is only shown inside its embed on the sites its owner listed.\n",
        403,
      );
    }
    if (path === null) return textResponse("Not found.\n", 404);
    const reader = deps.reader();
    const embed = await reader.resolveEmbed(embedId);
    if (embed?.kind !== "static" || embed.outputHash === null) return gone();
    const file = await reader.readEmbedFile(embedId, path);
    if (file === null) return textResponse("Not found.\n", 404, CDN_CACHE);
    if (sha256Hex(file.bytes) !== file.sha256) return textResponse("Not found.\n", 404);
    const document = file.mediaType.startsWith("text/html");
    if ((decision.kind === "document") !== document)
      return textResponse("Not found.\n", 404, CDN_CACHE);
    const headers = new Headers(
      studioContentHeaders({
        origin: originOf(request),
        basePath: embedBasePath(embedId),
        kind: decision.kind,
        mediaType: file.mediaType,
        hosted: true,
        embed: true,
        frameAncestors: embed.origins,
      }),
    );
    for (const [name, value] of Object.entries(PUBLIC_ORIGIN_HEADERS)) headers.set(name, value);
    if (document && request.method === "GET")
      await reader
        .countEmbedView({
          projectId: embed.projectId,
          path: analyticsPath(`/${path.replace(/(^|\/)index\.html?$/i, "$1")}`),
          address: clientAddress(request),
          agent: request.headers.get("user-agent") ?? "",
        })
        .catch(() => false);
    return new Response(request.method === "HEAD" ? null : new Uint8Array(file.bytes), {
      status: 200,
      headers,
    });
  });
}
