import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

import {
  ClientRequestError,
  errorText,
  NETWORK_MESSAGE,
  requestJson,
  sendJson,
  UNREADABLE_MESSAGE,
} from "./client-request";
import { saveAutoApprovePlans } from "./runs/automation-client";

afterEach(() => {
  vi.unstubAllGlobals();
});

function reply(status: number, body: unknown): Response {
  return new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

const Named = z.object({ name: z.string() });

describe("requestJson", () => {
  it("parses a good reply with its schema", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(reply(200, { name: "ok" })));
    expect(await requestJson("/x", Named)).toEqual({ ok: true, data: { name: "ok" } });
  });

  it("says the server could not be reached instead of the browser's own text", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("Failed to fetch")));
    expect(await requestJson("/x", Named)).toEqual({ ok: false, message: NETWORK_MESSAGE });
  });

  it("refuses a reply that does not match the schema", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(reply(200, { nope: 1 })));
    expect(await requestJson("/x", Named)).toEqual({ ok: false, message: UNREADABLE_MESSAGE });
  });

  it("passes the server's own error message through", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(reply(409, { error: { code: "x", message: "Name taken." } })),
    );
    expect(await requestJson("/x", Named)).toEqual({ ok: false, message: "Name taken." });
  });

  it("names the status when the error body is not JSON", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("oops", { status: 502 })));
    expect(await requestJson("/x", Named)).toEqual({
      ok: false,
      message: "The server answered HTTP 502.",
    });
  });
});

describe("sendJson", () => {
  it("throws a ClientRequestError carrying friendly copy", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("Load failed")));
    const failure: unknown = await sendJson("/x", "POST", Named, {}).catch(
      (error: unknown) => error,
    );
    expect(failure).toBeInstanceOf(ClientRequestError);
    expect(errorText(failure)).toBe(NETWORK_MESSAGE);
    expect(errorText(new Error("raw"), "Fallback.")).toBe("Fallback.");
  });
});

describe("saveAutoApprovePlans", () => {
  it("writes the workspace setting and returns what the server stored", async () => {
    const fetch = vi.fn().mockResolvedValue(
      reply(200, {
        automation: { autoApprovePlans: true, preapprovedTools: [], changedTools: [] },
      }),
    );
    vi.stubGlobal("fetch", fetch);
    expect(await saveAutoApprovePlans(true)).toEqual({ ok: true, data: true });
    expect(fetch).toHaveBeenCalledWith(
      "/api/settings/automation",
      expect.objectContaining({ method: "PUT", body: JSON.stringify({ autoApprovePlans: true }) }),
    );
  });

  it("reports a refusal so the switch can go back", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValue(
          reply(400, { error: { code: "invalid_request", message: "Only an admin can." } }),
        ),
    );
    expect(await saveAutoApprovePlans(true)).toEqual({ ok: false, message: "Only an admin can." });
  });
});
