import { describe, expect, it } from "vitest";

import { handleUnknownApiRoute } from "./api-not-found";

describe("handleUnknownApiRoute", () => {
  it("answers JSON naming the method, the path and where the API is described", async () => {
    const response = handleUnknownApiRoute(
      new Request("https://delegate.test/api/doesnotexist", { method: "POST" }),
    );
    expect(response.status).toBe(404);
    expect(response.headers.get("content-type")).toContain("application/json");
    expect(response.headers.get("cache-control")).toBe("no-store");
    const body: unknown = await response.json();
    expect(body).toEqual({
      error: {
        code: "not_found",
        message:
          "No API route answers POST /api/doesnotexist. The public API is described at /api/v1/openapi.json.",
      },
    });
  });

  it("does not echo an unbounded path", async () => {
    const response = handleUnknownApiRoute(
      new Request(`https://delegate.test/api/${"a".repeat(5_000)}`),
    );
    const body = (await response.json()) as { error: { message: string } };
    expect(body.error.message.length).toBeLessThan(400);
  });
});
