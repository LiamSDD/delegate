import { createServer, type Server } from "node:http";
import { type AddressInfo } from "node:net";

import { expect, test } from "@playwright/test";

const enabled =
  process.env.DELEGATE_BYOK === "1" &&
  process.env.DELEGATE_OWNER_MODE === "1" &&
  (process.env.DELEGATE_ENCRYPTION_KEY ?? "") !== "";

test.skip(
  !enabled,
  "Needs DELEGATE_BYOK=1, DELEGATE_OWNER_MODE=1 and a throwaway DELEGATE_ENCRYPTION_KEY on the dev server",
);

let server: Server;
let port = 0;

test.beforeAll(async () => {
  server = createServer((request, response) => {
    if (request.url === "/v1/models") {
      response.setHeader("content-type", "application/json");
      response.end(
        JSON.stringify({
          data: ["gpt-6.2-astra", "gpt-6.2-sol", "gpt-6.1-terra", "gpt-6-luna"].map((id) => ({
            id,
          })),
        }),
      );
      return;
    }
    response.statusCode = 404;
    response.end();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  port = (server.address() as AddressInfo).port;
});

test.afterAll(async () => {
  await new Promise<void>((resolve) =>
    server.close(() => {
      resolve();
    }),
  );
});

test("saves a key, assigns a model, survives a reload and deletes it", async ({ page }) => {
  await page.goto("/settings/models");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Models");
  await page.getByLabel("Provider").selectOption("custom-openai-compatible");
  await page.getByLabel("Base URL").fill(`http://localhost:${String(port)}/v1`);
  await page.getByLabel("API key").fill("Bearer local-test-key-1234\n");
  await expect(page.getByText("Will be saved as …1234")).toBeVisible();
  await page.getByLabel("Name").fill("Local fake");
  await page.getByRole("button", { name: "Test key and save" }).click();
  await expect(page.getByText("Key works. 4 models available.")).toBeVisible();

  await page.getByLabel("Planner key").selectOption({ label: "Local fake …1234" });
  await page.getByLabel("Planner model").fill("gpt-6.2-astra");
  await page.getByRole("button", { name: "Save model settings" }).click();
  await expect(page.getByText("Saved. New runs, chats and builds use these models.")).toBeVisible();

  await page.reload();
  await expect(page.getByText("…1234").first()).toBeVisible();
  await expect(page.getByLabel("Planner model")).toHaveValue("gpt-6.2-astra");
  expect(await page.content()).not.toContain("local-test-key-1234");

  const width = await page.evaluate(() => document.documentElement.scrollWidth);
  const viewport = page.viewportSize()?.width ?? 0;
  expect(width).toBeLessThanOrEqual(viewport);

  await page.getByRole("button", { name: "Delete" }).first().click();
  await expect(page.getByText("No keys saved yet")).toBeVisible();
});
