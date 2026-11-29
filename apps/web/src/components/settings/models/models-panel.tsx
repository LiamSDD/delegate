"use client";

import {
  catalogProvider,
  loadCredentialCatalog,
  loadProviderCatalog,
  SANDBOX_PROVIDER_ID,
} from "@delegate/runtime/catalog";
import { useState } from "react";

import {
  BUILD_SANDBOX_COPY,
  DEFAULT_MODEL_SETTINGS,
  MODELS_COPY,
  orderedProviders,
  settingsRequest,
} from "@/lib/models-settings";

import {
  callout,
  fieldGrid,
  SettingsBody,
  SettingsFooter,
  SettingsSection as Section,
} from "../section";

import { CapsForm, type CapsValue } from "./caps-form";
import { CredentialForm, type SavedCredential } from "./credential-form";
import { CredentialList, type CredentialRow } from "./credential-list";
import { ProviderPicker } from "./provider-picker";
import { RolePicker, type RoleChoice } from "./role-picker";
import { errorText, ModelsListSchema, NoContent, primaryButton, send } from "./shared";

export interface ModelsPanelInitial {
  credentials: CredentialRow[];
  roles: RoleChoice;
  settings: (CapsValue & { monthSpentUsd: number }) | null;
}

export function ModelsPanel({
  initial,
  ownSandbox = false,
  keysSaveable = true,
  operatorHints = false,
}: {
  initial: ModelsPanelInitial;
  ownSandbox?: boolean;
  keysSaveable?: boolean;
  operatorHints?: boolean;
}) {
  const [stale, setStale] = useState<string | null>(null);
  const providers = orderedProviders(loadProviderCatalog());
  const sandboxProvider = catalogProvider(loadCredentialCatalog(), SANDBOX_PROVIDER_ID);
  const [providerId, setProviderId] = useState(providers[0]?.id ?? "anthropic");
  const [credentials, setCredentials] = useState(initial.credentials);
  const [roles, setRoles] = useState<RoleChoice>(initial.roles);
  const [caps, setCaps] = useState<CapsValue>(() => {
    const { monthSpentUsd: _spent, ...editable } = initial.settings ?? DEFAULT_MODEL_SETTINGS;
    return editable;
  });
  const [liveModels, setLiveModels] = useState<Record<string, string[]>>({});
  const [saving, setSaving] = useState(false);
  const [note, setNote] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const provider = providers.find((candidate) => candidate.id === providerId);
  const monthSpentUsd = initial.settings?.monthSpentUsd ?? 0;
  const modelCredentials = credentials.filter((row) => row.providerId !== SANDBOX_PROVIDER_ID);
  const sandboxCredentials = credentials.filter((row) => row.providerId === SANDBOX_PROVIDER_ID);

  async function refresh(): Promise<boolean> {
    try {
      const overview = await send("/api/settings/models", "GET", ModelsListSchema);
      setCredentials(overview.credentials);
      setRoles(overview.roles);
      setStale(null);
      return true;
    } catch (failure) {
      setStale(`${MODELS_COPY.listStale} ${errorText(failure, "")}`.trim());
      return false;
    }
  }

  function saved(result: SavedCredential) {
    setLiveModels({ ...liveModels, [result.summary.id]: result.check.models });
    void refresh();
  }

  async function saveRoles() {
    setSaving(true);
    setNote(null);
    try {
      await send("/api/settings/models/roles", "PUT", NoContent, settingsRequest(roles, caps));
    } catch (failure) {
      setNote({ tone: "error", text: errorText(failure, "Not saved.") });
      setSaving(false);
      return;
    }
    setNote({
      tone: "ok",
      text: caps.useFreeModels
        ? "Saved. Every run uses the free models until you turn this off."
        : "Saved. New runs, chats and builds use these models.",
    });
    await refresh();
    setSaving(false);
  }

  return (
    <>
      <Section
        id="add-key"
        title="Add a key"
        lede="Pick the provider; the form asks for exactly the fields that provider needs."
      >
        {keysSaveable ? null : (
          <SettingsBody>
            <div role="note" className={callout.warning}>
              <p>{MODELS_COPY.savingOff}</p>
              {operatorHints ? (
                <p className="mt-1 text-xs">{MODELS_COPY.savingOffOperator}</p>
              ) : null}
            </div>
          </SettingsBody>
        )}
        <SettingsBody>
          <div className={fieldGrid}>
            <ProviderPicker providers={providers} value={providerId} onChange={setProviderId} />
          </div>
        </SettingsBody>
        {provider === undefined ? null : (
          <CredentialForm
            key={provider.id}
            provider={provider}
            onSaved={saved}
            layout="card"
            disabled={!keysSaveable}
          />
        )}
      </Section>
      <Section
        id="saved-keys"
        title="Saved keys"
        lede="Only the last four characters are ever shown."
        actions={
          modelCredentials.length === 0 ? undefined : (
            <span className="badge tabular">{modelCredentials.length} saved</span>
          )
        }
      >
        {stale === null ? null : (
          <SettingsBody>
            <p role="alert" className={callout.warning}>
              {stale}
            </p>
          </SettingsBody>
        )}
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
          <CredentialList
            credentials={sandboxCredentials}
            emptyText={BUILD_SANDBOX_COPY.empty}
            onChanged={() => void refresh()}
          />
          {sandboxCredentials.length > 0 ? null : (
            <CredentialForm
              provider={sandboxProvider}
              onSaved={saved}
              layout="card"
              disabled={!keysSaveable}
            />
          )}
        </Section>
      ) : null}
      <Section
        id="caps"
        title="Free models and limits"
        lede="Your keys spend your money, so you set the limits."
      >
        <CapsForm value={caps} monthSpentUsd={monthSpentUsd} onChange={setCaps} />
        <SettingsFooter
          hint={
            note === null ? null : (
              <p
                role="status"
                className={
                  note.tone === "ok"
                    ? "animate-fade-in text-sm text-success"
                    : "animate-fade-in text-sm text-danger"
                }
              >
                {note.text}
              </p>
            )
          }
        >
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
        </SettingsFooter>
      </Section>
    </>
  );
}
