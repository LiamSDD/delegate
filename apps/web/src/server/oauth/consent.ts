import type { AuthorizationRequest } from "./authorize";
import { A2A_RESOURCE_PATH } from "./metadata";

const SCOPE_COPY: Record<string, string> = {
  "missions:run":
    "Start Delegate missions and Autopilot runs and decide their plans, and read and cancel every run in this workspace, with its results.",
  "agents:run":
    "Send messages to the agents saved in this workspace, and read and cancel those agents' runs.",
};

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "[::1]", "localhost"]);

export interface ConsentView {
  heading: string;
  app: string;
  unverified: string | null;
  reach: string;
  scopes: string[];
}

export function scopeLines(scopes: readonly string[]): string[] {
  return scopes.map((scope) => SCOPE_COPY[scope] ?? scope);
}

function redirectApp(redirectUri: string): { name: string; app: string } {
  const url = new URL(redirectUri);
  if (url.protocol === "https:") return { name: url.host, app: url.host };
  if (url.protocol === "http:" && LOOPBACK_HOSTS.has(url.hostname))
    return { name: "An app on this computer", app: `An app on this computer (${url.host})` };
  const opener = `An app that opens ${url.protocol} links`;
  return { name: opener, app: opener };
}

function reachOf(resource: string, origin: string): string {
  return resource === `${origin}${A2A_RESOURCE_PATH}`
    ? "Access lasts one hour and only reaches Delegate's A2A endpoints."
    : "Access lasts one hour and only reaches Delegate's MCP endpoint.";
}

export function consentView(request: AuthorizationRequest, origin: string): ConsentView {
  const reach = reachOf(request.resource, origin);
  const scopes = scopeLines(request.scopes);
  const { client } = request;
  if (client.kind === "document" && client.host !== null)
    return {
      heading: `${client.clientName} wants to use Delegate`,
      app: client.host,
      unverified: null,
      reach,
      scopes,
    };
  const redirect = redirectApp(request.redirectUri);
  return {
    heading: `${redirect.name} wants to use Delegate`,
    app: redirect.app,
    unverified: `Registered automatically; Delegate has not verified this app. It calls itself “${client.clientName}”, a name anyone can choose.`,
    reach,
    scopes,
  };
}
