import type { Metadata } from "next";
import Link from "next/link";

import { SettingsFrame } from "@/components/settings/settings-frame";
import { WebhooksPanel } from "@/components/settings/webhooks/webhooks-panel";
import { getAppDatabase } from "@/server/db";
import { currentGuest } from "@/server/page-session";
import { flushSoon } from "@/server/webhooks/dispatch";
import { webhooksOverview } from "@/server/webhooks/settings-api";

export const metadata: Metadata = { title: "Webhooks" };

export const dynamic = "force-dynamic";

export default async function WebhooksPage() {
  const guest = await currentGuest();
  if (guest !== null) flushSoon(guest.app, guest.session);
  const overview = await webhooksOverview(
    guest?.app ?? (await getAppDatabase()),
    guest?.session ?? null,
  );
  return (
    <SettingsFrame
      current="/settings/webhooks"
      title="Be told when a run finishes or needs you"
      summary={
        <p>
          Register an HTTPS endpoint and Delegate posts a signed event to it instead of making you
          poll. API tokens for the REST API, the SDK and the{" "}
          <code className="rounded-xs bg-surface-2 px-1 py-0.5 font-mono text-xs text-text">
            delegate
          </code>{" "}
          CLI are on{" "}
          <Link href="/settings/connections" className="link">
            Connections
          </Link>
          .
        </p>
      }
    >
      <WebhooksPanel initial={overview} />
    </SettingsFrame>
  );
}
