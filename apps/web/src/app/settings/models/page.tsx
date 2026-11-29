import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { ModelsPanel } from "@/components/settings/models/models-panel";
import { SettingsFrame } from "@/components/settings/settings-frame";
import { isByokEnabled, isStudioEnabled } from "@/flags";
import { MODELS_COPY } from "@/lib/models-settings";
import { modelSettingsDeps } from "@/server/deps";
import { isOperatorSetupVisible } from "@/server/github-app-status";
import { modelsOverview } from "@/server/model-credentials";
import { currentGuest } from "@/server/page-session";
import { secretBoxFromEnv } from "@/server/secrets";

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
    <SettingsFrame current="/settings/models" title={MODELS_COPY.title} summary={MODELS_COPY.intro}>
      {expiry === null ? null : (
        <p className="max-w-2xl rounded-lg border border-warning/30 bg-warning-soft px-3 py-2 text-sm text-warning">
          {MODELS_COPY.keysExpire(dateFormat.format(new Date(expiry)))}
        </p>
      )}
      <ModelsPanel
        initial={{
          credentials: overview?.credentials ?? [],
          roles: overview?.roles ?? { planner: [], worker: [], fast: [] },
          settings: overview?.settings ?? null,
        }}
        ownSandbox={isStudioEnabled(process.env, "ownSandbox")}
        keysSaveable={secretBoxFromEnv(process.env) !== null}
        operatorHints={isOperatorSetupVisible(process.env)}
      />
    </SettingsFrame>
  );
}
