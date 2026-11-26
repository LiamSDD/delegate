import {
  FORBIDDEN_CONTENT_HEADERS,
  FRAME_SANDBOX,
  REQUIRED_CONTENT_HEADERS,
  decideContentRequest,
  studioContentHeaders,
} from "@delegate/studio";
import { expect, test, type Page, type Route } from "@playwright/test";

const ORIGIN = "http://localhost:3000";
const BASE = "/api/studio/preview/e2e-code-build/";

const classicBuild: Record<string, { mediaType: string; body: string }> = {
  "index.html": {
    mediaType: "text/html; charset=utf-8",
    body: '<!doctype html><html lang="en"><head><meta charset="UTF-8" /><title>App</title><script defer src="./assets/app-0a1b2c3d.js"></script><link rel="stylesheet" href="./assets/asset-9f8e7d6c.css"></head><body><div id="root"></div></body></html>',
  },
  "assets/app-0a1b2c3d.js": {
    mediaType: "text/javascript; charset=utf-8",
    body: '(function(){var root=document.getElementById("root");var h=document.createElement("h1");h.textContent="Built in the sandbox ("+String(window.origin)+")";root.appendChild(h);})();',
  },
  "assets/asset-9f8e7d6c.css": {
    mediaType: "text/css; charset=utf-8",
    body: "h1{font-family:system-ui;color:rgb(31, 95, 74)}",
  },
};

const moduleBuild: Record<string, { mediaType: string; body: string }> = {
  ...classicBuild,
  "index.html": {
    mediaType: "text/html; charset=utf-8",
    body:
      classicBuild["index.html"]?.body.replace(
        '<script defer src="',
        '<script type="module" crossorigin src="',
      ) ?? "",
  },
};

async function servePreview(
  page: Page,
  build: Record<string, { mediaType: string; body: string }>,
) {
  const served: { path: string; headers: Record<string, string> }[] = [];
  await page.route(`${ORIGIN}${BASE}**`, async (route: Route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname.slice(BASE.length) || "index.html";
    const headers = await request.allHeaders();
    const decision = decideContentRequest({
      method: request.method(),
      secFetchDest: headers["sec-fetch-dest"] ?? null,
      path,
    });
    const file = build[path];
    if (!decision.serve || file === undefined) {
      await route.fulfill({ status: 404, body: "" });
      return;
    }
    const responseHeaders = studioContentHeaders({
      origin: ORIGIN,
      basePath: BASE,
      kind: decision.kind,
      mediaType: file.mediaType,
      hosted: false,
    });
    served.push({ path, headers: responseHeaders });
    await route.fulfill({ status: 200, headers: responseHeaders, body: file.body });
  });
  await page.route(`${ORIGIN}/e2e-code-host`, (route) =>
    route.fulfill({
      status: 200,
      contentType: "text/html",
      body: `<!doctype html><html><body><iframe title="Code preview" sandbox="${FRAME_SANDBOX}" src="${BASE}"></iframe></body></html>`,
    }),
  );
  return served;
}

test.describe("code tier static preview", () => {
  test("serves the build with the isolation headers and runs its classic script in an opaque-origin frame", async ({
    page,
  }) => {
    const served = await servePreview(page, classicBuild);
    await page.goto("/e2e-code-host");
    const frame = page.frameLocator('iframe[title="Code preview"]');
    await expect(frame.locator("h1")).toHaveText("Built in the sandbox (null)");
    expect(served.map((entry) => entry.path).sort()).toEqual([
      "assets/app-0a1b2c3d.js",
      "assets/asset-9f8e7d6c.css",
      "index.html",
    ]);
    for (const entry of served) {
      for (const header of REQUIRED_CONTENT_HEADERS)
        expect(entry.headers[header], `${entry.path} ${header}`).toBeTruthy();
      for (const header of FORBIDDEN_CONTENT_HEADERS) expect(entry.headers[header]).toBeUndefined();
      expect(entry.headers["Content-Security-Policy"]).toContain(
        `script-src ${ORIGIN}${BASE}assets/`,
      );
    }
    const document = served.find((entry) => entry.path === "index.html");
    expect(classicBuild["index.html"]?.body).not.toMatch(
      /<script(?![^>]*\bsrc=)[^>]*>|type="module"|crossorigin|modulepreload/,
    );
    expect(document?.headers["Content-Security-Policy"]).toContain("sandbox allow-scripts");
  });

  test("would not run a module script with crossorigin in the same frame, which is why the template builds a classic one", async ({
    page,
  }) => {
    await servePreview(page, moduleBuild);
    await page.goto("/e2e-code-host");
    const frame = page.frameLocator('iframe[title="Code preview"]');
    await expect(frame.locator("#root")).toBeAttached();
    await page.waitForTimeout(500);
    await expect(frame.locator("h1")).toHaveCount(0);
  });
});
