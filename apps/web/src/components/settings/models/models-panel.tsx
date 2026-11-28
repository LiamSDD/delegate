"use client";

import {
  catalogProvider,
  loadCredentialCatalog,
  loadProviderCatalog,
  SANDBOX_PROVIDER_ID,
} from "@delegate/runtime";
import { useState } from "react";

import { BUILD_SANDBOX_COPY, orderedProviders, settingsRequest } from "@/lib/models-settings";

import { CapsForm, type CapsValue } from "./caps-form";
import { CredentialForm, type SavedCredential } from "./credential-form";
import { CredentialList, type CredentialRow } from "./credential-list";
import { ProviderPicker } from "./provider-picker";
import { RolePicker, type RoleChoice } from "./role-picker";
import { primaryButton, send, toneClass } from "./shared";

export interface ModelsPanelInitial {
  credentials: CredentialRow[];
  roles: RoleChoice;
  settings: (CapsValue & { monthSpentUsd: number }) | null;
}

const DEFAULT_CAPS: CapsValue & { monthSpentUsd: number } = {
  fallbackToFree: false,
  useFreeModels: false,
  runCapUsd: 2,
  monthCapUsd: 20,
  unpricedTokenCap: 300_000,
  monthSpentUsd: 0,
};

function Section({
  id,
  title,
  lede,
  children,
}: {
  id: string;
  title: string;
  lede: string;
  children: React.ReactNode;
}) {
  return (
    <section
      aria-labelledby={id}
      className="flex min-w-0 flex-col gap-5 border-t border-border pt-8"
    >
      <div className="flex max-w-2xl flex-col gap-2">
        <h2 id={id} className="text-lg font-medium text-text">
          {title}
        </h2>
        <p className="text-sm text-text-muted text-pretty">{lede}</p>
      </div>
      {children}
    </section>
  );
}

export function ModelsPanel({
  initial,
  ownSandbox = false,
}: {
  initial: ModelsPanelInitial;
  ownSandbox?: boolean;
}) {
  const providers = orderedProviders(loadProviderCatalog());
  const sandboxProvider = catalogProvider(loadCredentialCatalog(), SANDBOX_PROVIDER_ID);
  const [providerId, setProviderId] = useState(providers[0]?.id ?? "anthropic");
  const [credentials, setCredentials] = useState(initial.credentials);
  const [roles, setRoles] = useState<RoleChoice>(initial.roles);
  const [caps, setCaps] = useState<CapsValue>(() => {
    const { monthSpentUsd: _spent, ...editable } = initial.settings ?? DEFAULT_CAPS;
    return editable;
  });
  const [liveModels, setLiveModels] = useState<Record<string, string[]>>({});
  const [saving, setSaving] = useState(false);
  const [note, setNote] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const provider = providers.find((candidate) => candidate.id === providerId);
  const monthSpentUsd = initial.settings?.monthSpentUsd ?? 0;
  const modelCredentials = credentials.filter((row) => row.providerId !== SANDBOX_PROVIDER_ID);
  const sandboxCredentials = credentials.filter((row) => row.providerId === SANDBOX_PROVIDER_ID);

  async function refresh() {
    const overview = await send<ModelsPanelInitial>("/api/settings/models", "GET");
    setCredentials(overview.credentials);
    setRoles(overview.roles);
  }

  function saved(result: SavedCredential) {
    setLiveModels({ ...liveModels, [result.summary.id]: result.check.models });
    void refresh();
  }

  async function saveRoles() {
    setSaving(true);
    setNote(null);
    try {
      await send("/api/settings/models/roles", "PUT", settingsRequest(roles, caps));
      setNote({
        tone: "ok",
        text: caps.useFreeModels
          ? "Saved. Every run uses the free models until you turn this off."
          : "Saved. New runs, chats and builds use these models.",
      });
      await refresh();
    } catch (failure) {
      setNote({ tone: "error", text: failure instanceof Error ? failure.message : "Not saved." });
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="flex min-w-0 flex-col gap-10">
      <Section
        id="add-key"
        title="Add a key"
        lede="Pick the provider; the form asks for exactly the fields that provider needs."
      >
        <div className="flex max-w-xl flex-col gap-6">
          <ProviderPicker providers={providers} value={providerId} onChange={setProviderId} />
          {provider === undefined ? null : (
            <CredentialForm key={provider.id} provider={provider} onSaved={saved} />
          )}
        </div>
      </Section>
      <Section
        id="saved-keys"
        title="Saved keys"
        lede="Only the last four characters are ever shown."
      >
        <CredentialList credentials={modelCredentials} onChanged={() => void refresh()} />
      </Section>
      <Section
        id="roles"
        title="Which model does what"
        lede="Your choice applies to every run, chat and build in this workspace."
      >
        <RolePicker
          credentials={modelCredentials}
          roles={roles}
          liveModels={liveModels}
          onChange={setRoles}
        />
      </Section>
      {ownSandbox ? (
        <Section id="build-sandbox" title={BUILD_SANDBOX_COPY.title} lede={BUILD_SANDBOX_COPY.lede}>
          <div className="flex max-w-xl flex-col gap-6">
            <CredentialList
              credentials={sandboxCredentials}
              emptyText={BUILD_SANDBOX_COPY.empty}
              onChanged={() => void refresh()}
            />
            {sandboxCredentials.length > 0 ? null : (
              <CredentialForm provider={sandboxProvider} onSaved={saved} />
            )}
          </div>
        </Section>
      ) : null}
      <Section
        id="caps"
        title="Free models and limits"
        lede="Your keys spend your money, so you set the limits."
      >
        <CapsForm value={caps} monthSpentUsd={monthSpentUsd} onChange={setCaps} />
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            className={primaryButton}
            disabled={saving}
            onClick={() => {
              void saveRoles();
            }}
          >
            {saving ? "Saving…" : "Save model settings"}
          </button>
          {note === null ? null : (
            <p
              role="status"
              className={`rounded-md border px-3 py-2 text-sm ${toneClass[note.tone]}`}
            >
              {note.text}
            </p>
          )}
        </div>
      </Section>
    </div>
  );
}
