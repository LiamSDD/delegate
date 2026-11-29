import { Check } from "lucide-react";
import type { Metadata } from "next";
import { headers } from "next/headers";
import { notFound } from "next/navigation";

import { ConsentForm } from "@/components/oauth/consent-form";
import { PageHeader } from "@/components/ui/page";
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
    <>
      <div className="flex min-w-0 flex-col gap-4 px-5 pb-5 sm:px-6">
        {view.unverified === null ? null : (
          <p className="rounded-lg border border-warning/30 bg-warning-soft px-3 py-2 text-sm text-warning">
            {view.unverified}
          </p>
        )}
        <dl className="flex min-w-0 flex-col divide-y divide-border rounded-lg border border-border text-sm">
          <div className="flex min-w-0 flex-col gap-1 px-4 py-3">
            <dt className="text-xs text-text-subtle">App</dt>
            <dd className="title-card break-all">{view.app}</dd>
          </div>
          <div className="flex min-w-0 flex-col gap-1 px-4 py-3">
            <dt className="text-xs text-text-subtle">Sends you back to</dt>
            <dd className="font-mono text-xs break-all text-text">{redirectUri}</dd>
          </div>
        </dl>
        <div className="flex min-w-0 flex-col gap-2">
          <p className="text-xs text-text-subtle">If you allow it, the app can</p>
          <ul className="stagger flex min-w-0 flex-col gap-2">
            {view.scopes.map((line) => (
              <li key={line} className="flex min-w-0 items-start gap-2.5 text-sm text-text">
                <Check className="mt-0.5 size-4 shrink-0 text-text-muted" aria-hidden="true" />
                <span className="min-w-0 break-words">{line}</span>
              </li>
            ))}
          </ul>
        </div>
        <p className="text-sm text-text-muted text-pretty">
          {view.reach} Side effects such as connector writes and pull requests still wait for your
          approval here. The access appears under Settings → Connections, where you can revoke it.
        </p>
      </div>
      <ConsentForm params={params} />
    </>
  );
}

export default async function AuthorizePage({ searchParams }: AuthorizePageProps) {
  const deps = oauthDeps();
  if (!oauthEnabled(deps.interop)) notFound();
  const params = singleValues(await searchParams);
  const origin = await requestOrigin();
  const check = await checkAuthorizationRequest(params, origin, deps);
  return (
    <div className="flex flex-1 items-start justify-center px-4 py-10 sm:items-center sm:py-16">
      <section aria-labelledby="consent-title" className="panel w-full max-w-md min-w-0">
        <PageHeader
          className="px-5 pt-6 pb-5 sm:px-6 sm:pt-7"
          eyebrow="Connect an app"
          titleId="consent-title"
          title={
            check.kind === "valid"
              ? consentView(check.request, origin).heading
              : "This connection request cannot be used"
          }
        />
        {check.kind === "valid" ? (
          <ConsentDetails
            view={consentView(check.request, origin)}
            redirectUri={check.request.redirectUri}
            params={params}
          />
        ) : (
          <p className="px-5 pb-6 text-sm text-text-muted text-pretty sm:px-6">
            {check.kind === "refused"
              ? check.message
              : `${check.message} Go back to the app and start again.`}
          </p>
        )}
      </section>
    </div>
  );
}
