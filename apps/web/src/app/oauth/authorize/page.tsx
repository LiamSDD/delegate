import type { Metadata } from "next";
import { headers } from "next/headers";
import { notFound } from "next/navigation";

import { ConsentForm } from "@/components/oauth/consent-form";
import { checkAuthorizationRequest } from "@/server/oauth/authorize";
import { type ConsentView, consentView } from "@/server/oauth/consent";
import { oauthDeps } from "@/server/oauth/deps";
import { oauthEnabled } from "@/server/oauth/metadata";
import { siteOrigin } from "@/server/origin";

export const metadata: Metadata = { title: "Connect an app", robots: { index: false } };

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

interface ConsentDetailsProps {
  view: ConsentView;
  redirectUri: string;
  params: Record<string, string>;
}

function ConsentDetails({ view, redirectUri, params }: ConsentDetailsProps) {
  return (
    <section className="flex flex-col gap-6">
      {view.unverified === null ? null : (
        <p className="rounded-lg border border-warning/40 bg-warning-soft px-4 py-3 text-sm text-warning">
          {view.unverified}
        </p>
      )}
      <dl className="flex flex-col gap-3 rounded-lg border border-border px-4 py-4 text-sm">
        <div className="flex flex-col gap-1">
          <dt className="text-text-subtle">App</dt>
          <dd className="break-all">{view.app}</dd>
        </div>
        <div className="flex flex-col gap-1">
          <dt className="text-text-subtle">Sends you back to</dt>
          <dd className="font-mono text-xs break-all">{redirectUri}</dd>
        </div>
        <div className="flex flex-col gap-1">
          <dt className="text-text-subtle">It may</dt>
          <dd>
            <ul className="flex list-disc flex-col gap-1 pl-5">
              {view.scopes.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          </dd>
        </div>
      </dl>
      <p className="text-sm text-text-muted">
        {view.reach} Side effects such as connector writes and pull requests still wait for your
        approval here. The access appears under Settings → Connections, where you can revoke it.
      </p>
      <ConsentForm params={params} />
    </section>
  );
}

export default async function AuthorizePage({ searchParams }: AuthorizePageProps) {
  const deps = oauthDeps();
  if (!oauthEnabled(deps.interop)) notFound();
  const params = singleValues(await searchParams);
  const origin = await requestOrigin();
  const check = await checkAuthorizationRequest(params, origin, deps);
  return (
    <div className="mx-auto flex max-w-prose flex-col gap-8 px-4 pt-16 pb-24 sm:px-6 md:pt-24">
      <header className="flex flex-col gap-3">
        <p className="font-mono text-2xs tracking-label text-text-subtle uppercase">
          Connect an app
        </p>
        <h1 className="font-serif text-display-md tracking-display text-balance break-words">
          {check.kind === "valid"
            ? consentView(check.request, origin).heading
            : "This connection request cannot be used"}
        </h1>
      </header>
      {check.kind === "valid" ? (
        <ConsentDetails
          view={consentView(check.request, origin)}
          redirectUri={check.request.redirectUri}
          params={params}
        />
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
