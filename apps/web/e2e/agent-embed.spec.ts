import { createServer, type Server } from "node:http";

import { expect, test } from "@playwright/test";
import { z } from "zod";

const enabled = process.env.DELEGATE_FAKE_RUNNER === "1" && process.env.DELEGATE_INTEROP === "1";

test.skip(!enabled, "Needs DELEGATE_FAKE_RUNNER=1 and DELEGATE_INTEROP=1 on the dev server");

function serveShop(html: string): Promise<{ server: Server; url: string }> {
  const server = createServer((_request, response) => {
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    response.end(html);
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address !== null ? address.port : 0;
      resolve({ server, url: `http://127.0.0.1:${String(port)}` });
    });
  });
}

test("the one-line embed answers on a static page of another site", async ({
  page,
  request,
  baseURL,
}) => {
  const origin = baseURL ?? "http://localhost:3000";
  const created = await request.post(`${origin}/api/agents`, {
    headers: { origin },
    data: {
      spec: {
        name: "Shop helper",
        slug: `shop-helper-${String(Date.now())}`,
        instructions: "Answer questions about the shop briefly.",
        identityPrompt: "You are the shop's helper on its website.",
        roles: { main: "worker" },
        tools: [],
        knowledge: [],
        triggers: [{ kind: "manual" }],
        evals: [],
        approvals: { sideEffects: "deny" },
        model: { kind: "free" },
        share: { public: true },
        version: 2,
      },
    },
  });
  expect(created.status()).toBe(201);
  const { id } = z.object({ id: z.uuid() }).parse(await created.json());

  const shop = await serveShop(
    `<!doctype html><html><head><title>Shop</title></head><body><h1>Shop</h1><script src="${origin}/widget.js" data-agent="${id}" data-theme="dark" data-accent="#e4572e" data-position="left" data-label="Shop helper" async></script></body></html>`,
  );
  try {
    await page.goto(shop.url);
    await page.getByRole("button", { name: "Open Shop helper" }).click();
    const frame = page.frameLocator(`iframe[src^="${origin}/embed/${id}"]`);
    await expect(frame.getByRole("heading", { name: "Shop helper" })).toBeVisible({
      timeout: 30_000,
    });
    await frame.getByLabel("Message").fill("Do you ship abroad?");
    await frame.getByRole("button", { name: "Send" }).click();
    await expect(frame.getByText(/Simulated reply from Shop helper/)).toBeVisible({
      timeout: 60_000,
    });
    await expect(page.locator(`#delegate-widget-${id}`)).toHaveCSS("left", "20px");
  } finally {
    shop.server.close();
  }
});
