import { describe, expect, it } from "vitest";

import type { AuthorizationRequest, OAuthClientView } from "./authorize";
import { consentView, scopeLines } from "./consent";
import { OAUTH_SCOPES } from "./metadata";

const ORIGIN = "https://delegate.example";

function request(
  client: OAuthClientView,
  redirectUri: string,
  resource = `${ORIGIN}/api/mcp`,
): AuthorizationRequest {
  return {
    client,
    redirectUri,
    state: null,
    codeChallenge: "c".repeat(43),
    resource,
    scopes: ["agents:run"],
  };
}

function registered(clientName: string, redirectUris: string[]): OAuthClientView {
  return { clientId: "dlgoc_client", clientName, redirectUris, kind: "registered", host: null };
}

describe("consent copy", () => {
  it("says plainly which runs each scope can read and cancel", () => {
    expect(scopeLines(["agents:run"])).toEqual([
      "Send messages to the agents saved in this workspace, and read and cancel those agents' runs.",
    ]);
    expect(scopeLines(["missions:run"])).toEqual([
      "Start Delegate missions and Autopilot runs and decide their plans, and read and cancel every run in this workspace, with its results.",
    ]);
  });

  it("describes every scope the server can grant", () => {
    for (const scope of OAUTH_SCOPES) expect(scopeLines([scope])[0]).not.toBe(scope);
  });
});

describe("consent view", () => {
  it("names a registered client by where it sends you back, never by the name it chose", () => {
    const view = consentView(
      request(
        registered("Claude", ["https://claude-connect.example/cb"]),
        "https://claude-connect.example/cb",
      ),
      ORIGIN,
    );
    expect(view.heading).toBe("claude-connect.example wants to use Delegate");
    expect(view.app).toBe("claude-connect.example");
    expect(view.unverified).toBe(
      "Registered automatically; Delegate has not verified this app. It calls itself “Claude”, a name anyone can choose.",
    );
    expect(view.heading).not.toContain("Claude");
    expect(view.app).not.toContain("registered with Delegate");
  });

  it("labels loopback and private-use redirects of a registered client", () => {
    const loopback = consentView(
      request(
        registered("MCP client", ["http://127.0.0.1:33418/callback"]),
        "http://127.0.0.1:33418/callback",
      ),
      ORIGIN,
    );
    expect(loopback.heading).toBe("An app on this computer wants to use Delegate");
    expect(loopback.app).toBe("An app on this computer (127.0.0.1:33418)");
    const scheme = consentView(
      request(registered("Cursor", ["com.example.app:/callback"]), "com.example.app:/callback"),
      ORIGIN,
    );
    expect(scheme.heading).toBe("An app that opens com.example.app: links wants to use Delegate");
    expect(scheme.app).toBe("An app that opens com.example.app: links");
  });

  it("keeps the name of a client whose metadata document its own host serves", () => {
    const view = consentView(
      request(
        {
          clientId: "https://client.example/oauth/metadata.json",
          clientName: "Example MCP client",
          redirectUris: ["https://client.example/callback"],
          kind: "document",
          host: "client.example",
        },
        "https://client.example/callback",
      ),
      ORIGIN,
    );
    expect(view.heading).toBe("Example MCP client wants to use Delegate");
    expect(view.app).toBe("client.example");
    expect(view.unverified).toBeNull();
  });

  it("says which endpoint the access reaches", () => {
    const client = registered("Agent", ["https://agent.example/cb"]);
    expect(consentView(request(client, "https://agent.example/cb"), ORIGIN).reach).toBe(
      "Access lasts one hour and only reaches Delegate's MCP endpoint.",
    );
    expect(
      consentView(request(client, "https://agent.example/cb", `${ORIGIN}/a2a`), ORIGIN).reach,
    ).toBe("Access lasts one hour and only reaches Delegate's A2A endpoints.");
  });
});
