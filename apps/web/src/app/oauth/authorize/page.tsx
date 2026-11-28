import type { Metadata } from "next";
import { headers } from "next/headers";
import { notFound } from "next/navigation";

import { ConsentForm } from "@/components/oauth/consent-form";
import { checkAuthorizationRequest } from "@/server/oauth/authorize";
import { oauthDeps } from "@/server/oauth/deps";
import { oauthEnabled } from "@/server/oauth/metadata";
import { siteOrigin } from "@/server/origin";

export const metadata: Metadata = { title: "Connect an app", robots: { index: false } };

const SCOPE_COPY: Record<string, string> = {
  "missions:run": "Start Delegate missions and Autopilot runs, follow them and decide their plans.",
  "agents:run": "Send messages to the agents saved in this workspace.",
};

interface AuthorizePageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

function singleValues(raw: Record<string, string | string[] | undefined>): Record<string, string> {
  return Object.fromEntries(
    Object.entries(raw).flatMap(([key, value]) =>
      typeof value === "string" ? [[key, value]] : [],
    ),
  );
}

async function requestOrigin(): Promise<string> {
  const list = await headers();
  const host = list.get("host") ?? "localhost:3000";
  const url = `${host.startsWith("localhost") ? "http" : "https"}://${host}/oauth/authorize`;
  return siteOrigin(new Request(url, { headers: list }));
}

export default async function AuthorizePage({ searchParams }: AuthorizePageProps) {
  const deps = oauthDeps();
  if (!oauthEnabled(deps.interop)) notFound();
  const params = singleValues(await searchParams);
  const check = await checkAuthorizationRequest(params, await requestOrigin(), deps);
  return (
    <div className="mx-auto flex max-w-prose flex-col gap-8 px-4 pt-16 pb-24 sm:px-6 md:pt-24">
      <header className="flex flex-col gap-3">
        <p className="font-mono text-2xs tracking-label text-text-subtle uppercase">
          Connect an app
        </p>
        <h1 className="font-serif text-display-md tracking-display text-balance break-words">
          {check.kind === "valid"
            ? `${check.request.client.clientName} wants to use Delegate`
            : "This connection request cannot be used"}
        </h1>
      </header>
      {check.kind === "valid" ? (
        <section className="flex flex-col gap-6">
          <dl className="flex flex-col gap-3 rounded-lg border border-border px-4 py-4 text-sm">
            <div className="flex flex-col gap-1">
              <dt className="text-text-subtle">App</dt>
              <dd className="break-all">{check.request.client.host}</dd>
            </div>
            <div className="flex flex-col gap-1">
              <dt className="text-text-subtle">Sends you back to</dt>
              <dd className="font-mono text-xs break-all">{check.request.redirectUri}</dd>
            </div>
            <div className="flex flex-col gap-1">
              <dt className="text-text-subtle">It may</dt>
              <dd>
                <ul className="flex list-disc flex-col gap-1 pl-5">
                  {check.request.scopes.map((scope) => (
                    <li key={scope}>{SCOPE_COPY[scope] ?? scope}</li>
                  ))}
                </ul>
              </dd>
            </div>
          </dl>
          <p className="text-sm text-text-muted">
            Access lasts one hour and only reaches Delegate&apos;s MCP endpoint. Side effects such
            as connector writes and pull requests still wait for your approval here. The access
            appears under Settings → Connections, where you can revoke it.
          </p>
          <ConsentForm params={params} />
        </section>
      ) : (
        <p className="text-sm text-text-muted">
          {check.kind === "refused"
            ? check.message
            : `${check.message} Go back to the app and start again.`}
        </p>
      )}
    </div>
  );
}
