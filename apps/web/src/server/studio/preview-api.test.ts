import { STUDIO_COPY } from "@delegate/studio";
import { describe, expect, it } from "vitest";

import { handleHostedContent, handlePreviewContent } from "./preview-api";
import { STUDIO_OFF, STUDIO_ON, studioTestDeps, studioTestRequest } from "./testing";

describe("content routes, until the preview workstream lands", () => {
  it("never serve content, a cookie or a CORS grant", async () => {
    const deps = studioTestDeps(null);
    const request = studioTestRequest("/api/studio/preview/v1.a.b/index.html");
    for (const env of [STUDIO_OFF, STUDIO_ON])
      for (const response of [
        await handlePreviewContent(request, "v1.a.b", ["index.html"], deps, env),
        await handleHostedContent(request, "s".repeat(22), undefined, deps, env),
      ]) {
        expect(response.status).toBe(env === STUDIO_OFF ? 404 : 501);
        expect(response.headers.get("content-type")).toBe("text/plain; charset=utf-8");
        expect(response.headers.get("x-content-type-options")).toBe("nosniff");
        expect(response.headers.get("x-robots-tag")).toContain("noindex");
        expect(response.headers.get("set-cookie")).toBeNull();
        expect(response.headers.get("access-control-allow-origin")).toBeNull();
        expect(await response.text()).toBe(`${STUDIO_COPY.notAvailable.title}\n`);
      }
  });
});
