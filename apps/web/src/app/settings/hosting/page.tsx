import { createDbDeployStore } from "@delegate/db/studio-deploys";
import { HOSTING_COPY } from "@delegate/studio";
import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { HostingPanel } from "@/components/settings/hosting-panel";
import { SettingsFrame } from "@/components/settings/settings-frame";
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
    <SettingsFrame
      current="/settings/hosting"
      title="Put projects live on your own Vercel account"
      summary={
        <>
          <p>
            Projects get a free live preview in a Delegate sandbox. For a permanent address, connect
            your own Vercel account once: deploys, environment variables, domains, logs and
            rollbacks then all happen from each project&apos;s Deploy tab. Delegate never hosts your
            app on its own account.
          </p>
          <p className="field-hint break-words">{HOSTING_COPY.tokenHelp}</p>
        </>
      }
    >
      <HostingPanel
        initial={connection}
        available={secretBoxFromEnv(process.env) !== null}
        unavailableMessage={HOSTING_API_COPY.encryption}
      />
    </SettingsFrame>
  );
}
