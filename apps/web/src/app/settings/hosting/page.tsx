import { createDbDeployStore } from "@delegate/db/studio-deploys";
import { HOSTING_COPY } from "@delegate/studio";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { HostingPanel } from "@/components/settings/hosting-panel";
import { isStudioEnabled } from "@/flags";
import { currentGuest } from "@/server/page-session";
import { secretBoxFromEnv } from "@/server/secrets";
import { HOSTING_API_COPY } from "@/server/studio/hosting";

export const metadata: Metadata = { title: "Hosting" };

export const dynamic = "force-dynamic";

export default async function HostingPage() {
  if (!isStudioEnabled(process.env, "hosting")) notFound();
  const guest = await currentGuest();
  const connection =
    guest === null ? null : await createDbDeployStore(guest.app.db, guest.session).connection();
  return (
    <div className="mx-auto flex max-w-content min-w-0 flex-col gap-10 px-4 pt-16 pb-24 sm:px-6 md:pt-24">
      <header className="flex flex-col gap-4">
        <p className="font-mono text-2xs tracking-label text-text-subtle uppercase">
          <Link href="/settings" className="hover:text-text">
            Settings
          </Link>{" "}
          <span aria-hidden="true">/</span> Hosting
        </p>
        <h1 className="font-serif text-display-md tracking-display text-balance">Hosting</h1>
        <p className="max-w-2xl text-md text-text-muted text-pretty">
          Projects get a free live preview in a Delegate sandbox. For a permanent address, connect
          your own Vercel account once: deploys, environment variables, domains, logs and rollbacks
          then all happen from each project&apos;s Deploy tab. Delegate never hosts your app on its
          own account.
        </p>
        <p className="max-w-2xl text-sm text-text-muted">{HOSTING_COPY.tokenHelp}</p>
      </header>
      <HostingPanel
        initial={connection}
        available={secretBoxFromEnv(process.env) !== null}
        unavailableMessage={HOSTING_API_COPY.encryption}
      />
    </div>
  );
}
