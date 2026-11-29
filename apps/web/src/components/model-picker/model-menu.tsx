"use client";

import {
  catalogProvider,
  EFFORT_LABELS,
  modelDisplayName,
  type EffortLevel,
  type ProviderCatalog,
} from "@delegate/runtime/catalog";
import { ChevronLeft } from "lucide-react";
import { useId, useState, type SyntheticEvent } from "react";

import { CredentialForm, type SavedCredential } from "@/components/settings/models/credential-form";
import {
  credentialForProvider,
  currentChoice,
  effectiveEffort,
  effortOptions,
  MAX_SHORTCUT,
  moreModelGroups,
  readyGroups,
  type PickerOverview,
} from "@/lib/model-picker";
import { MODELS_COPY, orderedProviders } from "@/lib/models-settings";

import { BackItem, Group, LinkItem, MenuItem, Note, RadioItem, Separator } from "./menu-parts";

export type PickerView =
  | { name: "main" }
  | { name: "effort" }
  | { name: "more" }
  | { name: "model-id"; providerId: string | null }
  | { name: "add-key"; providerId: string; model: string };

export type PickerLoad =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "ready"; overview: PickerOverview };

export interface PickerActions {
  choose: (target: { credentialId: string; providerId: string; model: string }) => void;
  chooseCatalogue: (providerId: string, model: string) => void;
  useFree: () => void;
  setEffort: (level: EffortLevel) => void;
  show: (view: PickerView) => void;
  back: () => void;
  retest: (credentialId: string) => void;
  retry: () => void;
  keySaved: (providerId: string, model: string, saved: SavedCredential) => void;
}

export interface ModelMenuProps {
  id: string;
  load: PickerLoad;
  view: PickerView;
  catalog: ProviderCatalog;
  notice: string | null;
  testing: Readonly<Record<string, "busy" | { tone: "ok" | "warn" | "error"; text: string }>>;
  actions: PickerActions;
}

const EMPTY: PickerOverview = {
  credentials: [],
  roles: { planner: [], worker: [], fast: [] },
  settings: null,
};

export function ModelMenu(props: ModelMenuProps) {
  switch (props.view.name) {
    case "main":
      return <MainView {...props} />;
    case "effort":
      return <EffortView {...props} />;
    case "more":
      return <MoreView {...props} />;
    case "model-id":
      return <ModelIdView {...props} providerId={props.view.providerId} />;
    case "add-key":
      return <AddKeyView {...props} providerId={props.view.providerId} model={props.view.model} />;
  }
}

function overviewOf(load: PickerLoad): PickerOverview {
  return load.status === "ready" ? load.overview : EMPTY;
}

function MainView({ id, load, catalog, notice, testing, actions }: ModelMenuProps) {
  const overview = overviewOf(load);
  const choice = currentChoice(overview, catalog);
  const groups = readyGroups(overview, catalog);
  const readyCount = groups.reduce((sum, group) => sum + group.models.length, 0);
  const freeShortcut = load.status === "ready" && readyCount < MAX_SHORTCUT ? readyCount + 1 : null;
  const effort = effectiveEffort(choice);
  return (
    <>
      {notice === null ? null : <Note tone="error">{notice}</Note>}
      {load.status === "loading" ? <Note>Loading your models…</Note> : null}
      {load.status === "error" ? <Note tone="error">{load.message}</Note> : null}
      {load.status === "ready" && overview.credentials.length === 0 ? (
        <Note>No keys saved yet. Pick a model under More models to add its key.</Note>
      ) : null}
      {choice.kind === "model" && choice.mixed ? (
        <Note>Your roles use different models. Picking one here sets it for all of them.</Note>
      ) : null}
      <div
        id={`${id}-menu`}
        role="menu"
        aria-label="Model"
        aria-busy={load.status === "loading"}
        className="animate-fade-in"
      >
        {load.status === "error" ? (
          <>
            <MenuItem onSelect={actions.retry}>Try again</MenuItem>
            <Separator />
          </>
        ) : null}
        {groups.map((group) => {
          const note = testing[group.credential.id];
          return (
            <Group
              key={group.credential.id}
              id={`${id}-key-${group.credential.id}`}
              heading={`${group.credential.label} …${group.credential.keyTail}`}
              status={group.statusText}
            >
              {group.models.map((model) => (
                <RadioItem
                  key={model.key}
                  detail={group.providerName}
                  checked={
                    choice.kind === "model" &&
                    choice.credentialId === model.credentialId &&
                    choice.model === model.model
                  }
                  shortcut={model.shortcut}
                  onSelect={() => {
                    actions.choose(model);
                  }}
                >
                  {model.displayName}
                </RadioItem>
              ))}
              {group.models.length === 0 ? (
                <MenuItem
                  detail={group.providerName}
                  onSelect={() => {
                    actions.show({ name: "model-id", providerId: group.credential.providerId });
                  }}
                >
                  Type a model id…
                </MenuItem>
              ) : null}
              {group.failed || note !== undefined ? (
                <MenuItem
                  disabled={note === "busy"}
                  detail={
                    note === undefined
                      ? `The last check said this key is ${group.statusText ?? "not working"}.`
                      : note === "busy"
                        ? "Testing…"
                        : note.text
                  }
                  onSelect={() => {
                    actions.retest(group.credential.id);
                  }}
                >
                  Test again
                </MenuItem>
              ) : null}
            </Group>
          );
        })}
        {groups.length > 0 ? <Separator /> : null}
        <RadioItem
          checked={load.status === "ready" && choice.kind === "free"}
          detail="No key needed, no cost"
          shortcut={freeShortcut}
          disabled={load.status !== "ready"}
          onSelect={actions.useFree}
        >
          Free models
        </RadioItem>
        <Separator />
        {choice.kind === "model" && choice.effortParameter !== undefined ? (
          <MenuItem
            submenu
            dataView="effort"
            detail={effort === null ? undefined : EFFORT_LABELS[effort]}
            onSelect={() => {
              actions.show({ name: "effort" });
            }}
          >
            Effort
          </MenuItem>
        ) : null}
        <MenuItem
          submenu
          dataView="more"
          disabled={load.status !== "ready"}
          onSelect={() => {
            actions.show({ name: "more" });
          }}
        >
          More models
        </MenuItem>
        <Separator />
        <LinkItem href="/settings/models">Manage models…</LinkItem>
      </div>
    </>
  );
}

function EffortView({ id, load, catalog, actions }: ModelMenuProps) {
  const choice = currentChoice(overviewOf(load), catalog);
  const options = effortOptions(choice);
  const name = choice.kind === "model" ? choice.displayName : "this model";
  return (
    <>
      {choice.kind === "model" && choice.effortParameter?.unverified === true ? (
        <Note>Not yet confirmed for {name}; the provider may refuse a level.</Note>
      ) : null}
      <div
        id={`${id}-menu`}
        role="menu"
        aria-label={`Effort for ${name}`}
        className="animate-fade-in"
      >
        <BackItem label="Effort" onBack={actions.back} />
        <Separator />
        {options.map((option) => (
          <RadioItem
            key={option.level}
            checked={option.checked}
            detail={option.isDefault ? "Default" : undefined}
            onSelect={() => {
              actions.setEffort(option.level);
            }}
          >
            {option.label}
          </RadioItem>
        ))}
      </div>
    </>
  );
}

function MoreView({ id, load, catalog, actions }: ModelMenuProps) {
  const overview = overviewOf(load);
  const choice = currentChoice(overview, catalog);
  return (
    <div id={`${id}-menu`} role="menu" aria-label="More models" className="animate-fade-in">
      <BackItem label="More models" onBack={actions.back} />
      <Separator />
      {moreModelGroups(catalog).map(({ provider, models }) => {
        const saved = credentialForProvider(overview, provider.id);

        return (
          <Group
            key={provider.id}
            id={`${id}-provider-${provider.id}`}
            heading={provider.name}
            status={saved === undefined ? "needs a key" : "key saved"}
            statusTone="muted"
          >
            {models.map((model) => (
              <RadioItem
                key={model.id}
                checked={
                  choice.kind === "model" &&
                  choice.providerId === provider.id &&
                  choice.model === model.id
                }
                onSelect={() => {
                  actions.chooseCatalogue(provider.id, model.id);
                }}
              >
                {model.displayName}
              </RadioItem>
            ))}
            {models.length === 0 ? (
              <MenuItem
                onSelect={() => {
                  actions.show({ name: "model-id", providerId: provider.id });
                }}
              >
                Any {provider.name} model id…
              </MenuItem>
            ) : null}
          </Group>
        );
      })}
      <Separator />
      <MenuItem
        detail="Including models released after this page was written"
        onSelect={() => {
          actions.show({ name: "model-id", providerId: null });
        }}
      >
        Type any model id…
      </MenuItem>
    </div>
  );
}

function DialogHeader({
  titleId,
  title,
  onBack,
}: {
  titleId: string;
  title: string;
  onBack: () => void;
}) {
  return (
    <div className="-mx-1 flex min-w-0 items-center gap-1.5 border-b border-border px-1 pb-2">
      <button
        type="button"
        onClick={onBack}
        aria-label="Back"
        className="btn btn-ghost btn-sm btn-icon"
      >
        <ChevronLeft className="size-4" strokeWidth={1.75} aria-hidden="true" />
      </button>
      <h2 id={titleId} className="title-card min-w-0 truncate">
        {title}
      </h2>
    </div>
  );
}

function ModelIdView({
  id,
  catalog,
  actions,
  providerId,
}: ModelMenuProps & { providerId: string | null }) {
  const titleId = useId();
  const providers = orderedProviders(catalog);
  const [chosen, setChosen] = useState(providerId ?? providers[0]?.id ?? "");
  const [model, setModel] = useState("");
  const fixed = providerId === null ? null : catalogProvider(catalog, providerId);
  const submit = (event: SyntheticEvent<HTMLFormElement>) => {
    event.preventDefault();
    event.stopPropagation();
    const trimmed = model.trim();
    if (trimmed === "" || chosen === "") return;
    actions.chooseCatalogue(chosen, trimmed);
  };
  return (
    <div
      id={`${id}-dialog`}
      role="dialog"
      aria-labelledby={titleId}
      className="animate-fade-in p-2"
    >
      <DialogHeader
        titleId={titleId}
        title={fixed === null ? "Any model id" : `Any ${fixed.name} model id`}
        onBack={actions.back}
      />
      <form onSubmit={submit} className="flex flex-col gap-3 pt-3">
        {fixed === null ? (
          <div className="flex flex-col gap-1.5">
            <label htmlFor={`${id}-provider`} className="field-label">
              Provider
            </label>
            <select
              id={`${id}-provider`}
              className="field"
              value={chosen}
              onChange={(event) => {
                setChosen(event.target.value);
              }}
            >
              {providers.map((provider) => (
                <option key={provider.id} value={provider.id}>
                  {provider.name}
                </option>
              ))}
            </select>
          </div>
        ) : null}
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`${id}-model`} className="field-label">
            Model id
          </label>
          <input
            id={`${id}-model`}
            className="field font-mono"
            value={model}
            required
            maxLength={200}
            spellCheck={false}
            autoComplete="off"
            autoCapitalize="off"
            placeholder="Exactly as the provider lists it"
            onChange={(event) => {
              setModel(event.target.value);
            }}
          />
          <p className="field-hint text-pretty">{MODELS_COPY.anyModel}</p>
        </div>
        <button type="submit" className="btn btn-primary" disabled={model.trim() === ""}>
          Use this model
        </button>
      </form>
    </div>
  );
}

function AddKeyView({
  id,
  catalog,
  actions,
  providerId,
  model,
}: ModelMenuProps & { providerId: string; model: string }) {
  const titleId = useId();
  const provider = catalogProvider(catalog, providerId);
  return (
    <div
      id={`${id}-dialog`}
      role="dialog"
      aria-labelledby={titleId}
      className="animate-fade-in p-2"
    >
      <DialogHeader
        titleId={titleId}
        title={`Add your ${provider.name} key`}
        onBack={actions.back}
      />
      <p className="pt-3 pb-3 text-xs text-text-muted text-pretty">
        To use {modelDisplayName(provider, model)}. Saved encrypted for this workspace; only the
        last four characters are ever shown again.
      </p>
      <CredentialForm
        provider={provider}
        onSaved={(saved) => {
          actions.keySaved(providerId, model, saved);
        }}
      />
    </div>
  );
}
