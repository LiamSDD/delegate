"use client";

import { loadProviderCatalog, type EffortLevel } from "@delegate/runtime";
import { ChevronDown } from "lucide-react";
import { useCallback, useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";

import { type SavedCredential } from "@/components/settings/models/credential-form";
import { send } from "@/components/settings/models/shared";
import {
  applyBody,
  assignedFromBody,
  type AssignedModel,
  chooseModelBody,
  currentChoice,
  effortBody,
  freeModelsBody,
  credentialForProvider,
  overviewFor,
  PickerOverviewSchema,
  triggerLabel,
  type PickerOverview,
  type PickerRequestBody,
} from "@/lib/model-picker";
import { checkMessage, type CheckLike } from "@/lib/models-settings";
import { cn } from "@/lib/utils";

import { ITEM_SELECTOR } from "./menu-parts";
import { ModelMenu, type PickerActions, type PickerLoad, type PickerView } from "./model-menu";

const OVERVIEW_PATH = "/api/settings/models";
const ROLES_PATH = "/api/settings/models/roles";

const failureText = (failure: unknown, fallback: string) =>
  failure instanceof Error ? failure.message : fallback;

export function ModelPicker({
  initial,
  defaultOpen = false,
  defaultView = { name: "main" },
  onError,
  panelHost,
  placement = "below",
  value,
  onChoose,
}: {
  initial?: PickerOverview;
  defaultOpen?: boolean;
  defaultView?: PickerView;
  onError?: (message: string | null) => void;
  panelHost?: HTMLElement;
  placement?: "below" | "above";
  value?: AssignedModel;
  onChoose?: (choice: AssignedModel) => void;
}) {
  const catalog = loadProviderCatalog();
  const id = useId();
  const wrapper = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const returnTo = useRef<string | null>(null);
  const [load, setLoad] = useState<PickerLoad>(
    initial === undefined ? { status: "loading" } : { status: "ready", overview: initial },
  );
  const [open, setOpen] = useState(defaultOpen);
  const [view, setView] = useState<PickerView>(defaultView);
  const [notice, setNotice] = useState<string | null>(null);
  const [testing, setTesting] = useState<
    Record<string, "busy" | { tone: "ok" | "warn" | "error"; text: string }>
  >({});

  const fetchOverview = useCallback(async () => {
    setLoad({ status: "loading" });
    try {
      const overview = PickerOverviewSchema.parse(await send<unknown>(OVERVIEW_PATH, "GET"));
      setLoad({ status: "ready", overview });
    } catch (failure) {
      setLoad({
        status: "error",
        message: `Your models could not be loaded. ${failureText(failure, "")}`.trim(),
      });
    }
  }, []);

  useEffect(() => {
    if (initial !== undefined) return;
    void fetchOverview();
  }, [initial, fetchOverview]);

  const close = useCallback((focusTrigger: boolean) => {
    setOpen(false);
    setView({ name: "main" });
    if (focusTrigger) trigger.current?.focus();
  }, []);

  useEffect(() => {
    if (!open) return;
    const onPointer = (event: PointerEvent) => {
      const target = event.target;
      if (
        target instanceof Node &&
        (wrapper.current?.contains(target) === true || panel.current?.contains(target) === true)
      )
        return;
      close(false);
    };
    document.addEventListener("pointerdown", onPointer);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
    };
  }, [open, close]);

  useEffect(() => {
    if (!open) return;
    const root = panel.current;
    if (root === null) return;
    const remembered = returnTo.current;
    returnTo.current = null;
    const target =
      (remembered === null
        ? null
        : root.querySelector<HTMLElement>(`[data-view="${remembered}"]`)) ??
      root.querySelector<HTMLElement>('[role="menuitemradio"][aria-checked="true"]') ??
      root.querySelector<HTMLElement>(ITEM_SELECTOR) ??
      root.querySelector<HTMLElement>("input, select, textarea") ??
      root.querySelector<HTMLElement>("button");
    target?.focus();
  }, [open, view, load.status]);

  const controlled = onChoose !== undefined;
  const shown: PickerLoad =
    load.status === "ready" && controlled
      ? { status: "ready", overview: overviewFor(load.overview, value ?? { kind: "free" }) }
      : load;
  const overview = shown.status === "ready" ? shown.overview : null;

  async function commit(
    body: PickerRequestBody,
    base: PickerOverview | null = overview,
    failurePrefix = "The model was not changed.",
  ) {
    if (base === null) return;
    if (onChoose !== undefined) {
      onChoose(assignedFromBody(base, body));
      setNotice(null);
      onError?.(null);
      close(true);
      return;
    }
    setLoad({ status: "ready", overview: applyBody(base, body) });
    setNotice(null);
    onError?.(null);
    close(true);
    try {
      const saved = PickerOverviewSchema.parse(await send<unknown>(ROLES_PATH, "PUT", body));
      setLoad({ status: "ready", overview: saved });
    } catch (failure) {
      const message = `${failurePrefix} ${failureText(failure, "")}`.trim();
      setLoad({ status: "ready", overview: base });
      setNotice(message);
      onError?.(message);
    }
  }

  function chooseCatalogue(providerId: string, model: string) {
    if (overview === null) return;
    const credential = credentialForProvider(overview, providerId);
    if (credential === undefined) {
      setView({ name: "add-key", providerId, model });
      return;
    }
    void commit(
      chooseModelBody(overview, catalog, { credentialId: credential.id, model, providerId }),
    );
  }

  async function retest(credentialId: string) {
    setTesting((current) => ({ ...current, [credentialId]: "busy" }));
    try {
      const { check } = await send<{ check: CheckLike }>(
        `${OVERVIEW_PATH}/${credentialId}/test`,
        "POST",
      );
      setTesting((current) => ({ ...current, [credentialId]: checkMessage(check) }));
      setLoad((current) =>
        current.status !== "ready"
          ? current
          : {
              status: "ready",
              overview: {
                ...current.overview,
                credentials: current.overview.credentials.map((row) =>
                  row.id === credentialId ? { ...row, lastStatus: check.status } : row,
                ),
              },
            },
      );
    } catch (failure) {
      setTesting((current) => ({
        ...current,
        [credentialId]: { tone: "error", text: failureText(failure, "The test did not run.") },
      }));
    }
  }

  function keySaved(providerId: string, model: string, saved: SavedCredential) {
    if (overview === null) return;
    const credential = {
      id: saved.summary.id,
      providerId,
      label: saved.summary.label,
      keyTail: saved.summary.keyTail,
      expiresAt: null,
      lastStatus: saved.check.status,
    };
    const withKey = { ...overview, credentials: [...overview.credentials, credential] };
    setLoad((current) =>
      current.status === "ready"
        ? {
            status: "ready",
            overview: {
              ...current.overview,
              credentials: [...current.overview.credentials, credential],
            },
          }
        : current,
    );
    if (saved.check.status !== "valid") return;
    void commit(
      chooseModelBody(withKey, catalog, { credentialId: credential.id, model, providerId }),
      withKey,
      "Your key was saved but the model was not changed.",
    );
  }

  const actions: PickerActions = {
    choose: (target) => {
      if (overview !== null) void commit(chooseModelBody(overview, catalog, target));
    },
    chooseCatalogue,
    useFree: () => {
      if (overview !== null) void commit(freeModelsBody(overview));
    },
    setEffort: (level: EffortLevel) => {
      if (overview === null) return;
      void commit(effortBody(overview, currentChoice(overview, catalog), level));
    },
    show: (next) => {
      setView(next);
    },
    back: () => {
      if (view.name === "effort" || view.name === "more") returnTo.current = view.name;
      setView(
        view.name === "add-key" || view.name === "model-id" ? { name: "more" } : { name: "main" },
      );
    },
    retest: (credentialId) => {
      void retest(credentialId);
    },
    retry: () => {
      void fetchOverview();
    },
    keySaved,
  };

  function openMenu() {
    setView({ name: "main" });
    setOpen(true);
  }

  function onTriggerKey(event: KeyboardEvent<HTMLButtonElement>) {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      openMenu();
    }
  }

  function onPanelKey(event: KeyboardEvent<HTMLDivElement>) {
    const root = panel.current;
    if (root === null) return;
    const inForm = view.name === "model-id" || view.name === "add-key";
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      if (view.name === "main") close(true);
      else actions.back();
      return;
    }
    if (inForm) return;
    if (event.key === "Tab") {
      trigger.current?.focus();
      close(false);
      return;
    }
    const items = [...root.querySelectorAll<HTMLElement>(ITEM_SELECTOR)];
    const index = items.indexOf(document.activeElement as HTMLElement);
    const focusAt = (next: number) => {
      items[(next + items.length) % items.length]?.focus();
    };
    switch (event.key) {
      case "ArrowDown":
        event.preventDefault();
        focusAt(index + 1);
        return;
      case "ArrowUp":
        event.preventDefault();
        focusAt(index === -1 ? -1 : index - 1);
        return;
      case "Home":
        event.preventDefault();
        focusAt(0);
        return;
      case "End":
        event.preventDefault();
        focusAt(-1);
        return;
      case "ArrowRight": {
        const current = items[index];
        if (current?.getAttribute("aria-haspopup") === "menu") {
          event.preventDefault();
          current.click();
        }
        return;
      }
      case "ArrowLeft":
        if (view.name !== "main") {
          event.preventDefault();
          actions.back();
        }
        return;
    }
    if (view.name === "main" && /^[1-9]$/.test(event.key)) {
      const match = root.querySelector<HTMLElement>(`[data-shortcut="${event.key}"]`);
      if (match !== null) {
        event.preventDefault();
        match.click();
      }
    }
  }

  const label =
    shown.status === "loading"
      ? "Loading models"
      : shown.status === "error"
        ? "Models"
        : triggerLabel(currentChoice(shown.overview, catalog));
  const dialog = view.name === "model-id" || view.name === "add-key";
  const panelNode = open ? (
    <div
      ref={panel}
      onKeyDown={onPanelKey}
      data-placement={placement}
      className={cn(
        "absolute z-40 overflow-y-auto overscroll-contain rounded-xl border border-border bg-surface p-1.5 text-left shadow-lg",
        placement === "above"
          ? "bottom-full left-0 mb-2 max-h-[min(34rem,calc(100dvh-12rem))] w-[min(22rem,calc(100vw-1.5rem))]"
          : "inset-x-0 top-full mt-2 max-h-[min(34rem,calc(100dvh-10rem))] sm:left-auto sm:w-88",
      )}
    >
      <ModelMenu
        key={view.name}
        id={id}
        load={shown}
        view={view}
        catalog={catalog}
        notice={notice}
        testing={testing}
        actions={actions}
      />
    </div>
  ) : null;

  return (
    <div ref={wrapper} className="min-w-0">
      <button
        ref={trigger}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? `${id}-${dialog ? "dialog" : "menu"}` : undefined}
        aria-label={`Model: ${label}`}
        aria-busy={load.status === "loading" ? true : undefined}
        title={label}
        onClick={() => {
          if (open) close(false);
          else openMenu();
        }}
        onKeyDown={onTriggerKey}
        className={cn(
          "inline-flex h-8 max-w-full min-w-0 items-center gap-1.5 rounded-md px-2 text-sm transition-colors hover:bg-surface-2 hover:text-text focus-visible:bg-surface-2 aria-expanded:bg-surface-2 aria-expanded:text-text",
          load.status === "loading" ? "text-text-subtle" : "text-text-muted",
          notice === null ? null : "text-danger",
        )}
      >
        <span className="min-w-0 truncate">{label}</span>
        <ChevronDown className="size-3.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
      </button>
      {panelHost === undefined ? panelNode : createPortal(panelNode, panelHost)}
    </div>
  );
}
