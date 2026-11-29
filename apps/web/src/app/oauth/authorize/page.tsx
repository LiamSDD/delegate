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
    <section className="flex min-w-0 flex-col gap-4">
      {view.unverified === null ? null : (
        <p className="rounded-lg border border-warning/30 bg-warning-soft px-3 py-2 text-sm text-warning">
          {view.unverified}
        </p>
      )}
      <dl className="card flex min-w-0 flex-col divide-y divide-border text-sm">
        <div className="flex min-w-0 flex-col gap-1 px-4 py-3">
          <dt className="text-xs text-text-subtle">App</dt>
          <dd className="font-medium break-all text-text">{view.app}</dd>
        </div>
        <div className="flex min-w-0 flex-col gap-1 px-4 py-3">
          <dt className="text-xs text-text-subtle">Sends you back to</dt>
          <dd className="font-mono text-xs break-all text-text">{redirectUri}</dd>
        </div>
        <div className="flex min-w-0 flex-col gap-1 px-4 py-3">
          <dt className="text-xs text-text-subtle">It may</dt>
          <dd className="text-text">
            <ul className="flex list-disc flex-col gap-1 pl-4">
              {view.scopes.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          </dd>
        </div>
      </dl>
      <p className="text-sm text-text-muted text-pretty">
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
    <div className="page py-8 sm:py-16">
      <div className="mx-auto flex w-full max-w-lg min-w-0 flex-col gap-6">
        <header className="flex flex-col gap-2">
          <p className="eyebrow">Connect an app</p>
          <h1 className="font-serif text-display-sm tracking-display text-balance break-words">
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
          <p className="card p-4 text-sm text-text-muted text-pretty">
            {check.kind === "refused"
              ? check.message
              : `${check.message} Go back to the app and start again.`}
          </p>
        )}
      </div>
    </div>
  );
}
