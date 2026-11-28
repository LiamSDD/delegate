import {
  contentPath,
  decideContentRequest,
  EMBED_COPY,
  embedBasePath,
  PUBLIC_ORIGIN_HEADERS,
  studioContentHeaders,
} from "@delegate/studio";
import { sha256Hex } from "@delegate/studio/node";
import { z } from "zod";

import { guarded, originOf, type SiteDeps } from "./handlers";
import { CDN_CACHE, textResponse } from "./site";

const gone = () => textResponse(EMBED_COPY.revoked, 404);

export function handleEmbedContent(
  request: Request,
  embedId: string,
  segments: readonly string[] | undefined,
  deps: SiteDeps,
): Promise<Response> {
  return guarded(async () => {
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
    return new Response(request.method === "HEAD" ? null : new Uint8Array(file.bytes), {
      status: 200,
      headers,
    });
  });
}
