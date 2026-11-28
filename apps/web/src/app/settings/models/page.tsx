import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { ModelsPanel } from "@/components/settings/models/models-panel";
import { isByokEnabled, isStudioEnabled } from "@/flags";
import { MODELS_COPY } from "@/lib/models-settings";
import { modelSettingsDeps } from "@/server/deps";
import { modelsOverview } from "@/server/model-credentials";
import { currentGuest } from "@/server/page-session";

export const metadata: Metadata = { title: "Models" };

const dateFormat = new Intl.DateTimeFormat("en-GB", { dateStyle: "long", timeZone: "UTC" });

export default async function ModelsPage() {
  if (!isByokEnabled(process.env)) notFound();
  const guest = await currentGuest();
  const deps = modelSettingsDeps();
  const overview =
    guest === null ? null : await modelsOverview(deps.store(guest.app), guest.session, new Date());
  const expiry = overview?.credentials.find((row) => row.expiresAt !== null)?.expiresAt ?? null;
  return (
    <div className="mx-auto flex max-w-content min-w-0 flex-col gap-10 px-4 pt-16 pb-24 sm:px-6 md:pt-24">
      <header className="flex flex-col gap-4">
        <p className="font-mono text-2xs tracking-label text-text-subtle uppercase">
          <Link href="/settings" className="hover:text-text">
            Settings
          </Link>{" "}
          <span aria-hidden="true">/</span> {MODELS_COPY.title}
        </p>
        <h1 className="font-serif text-display-md tracking-display text-balance">
          {MODELS_COPY.title}
        </h1>
        <p className="max-w-2xl text-md text-text-muted text-pretty">{MODELS_COPY.intro}</p>
        {expiry === null ? null : (
          <p className="max-w-2xl rounded-md border border-warning/40 bg-warning-soft px-3 py-2 text-sm text-warning">
            {MODELS_COPY.guestNotice(dateFormat.format(new Date(expiry)))}
          </p>
        )}
      </header>
      <ModelsPanel
        initial={{
          credentials: overview?.credentials ?? [],
          roles: overview?.roles ?? { planner: [], worker: [], fast: [] },
          settings: overview?.settings ?? null,
        }}
        ownSandbox={isStudioEnabled(process.env, "ownSandbox")}
      />
    </div>
  );
}
