"use client";

import { useEffect, useRef, useSyncExternalStore, type KeyboardEvent, type ReactNode } from "react";

export interface EvalView {
  id: string;
  label: string;
  anchors?: readonly string[];
  panel: ReactNode;
}

const SELECT_EVENT = "evals:select";

function subscribe(onChange: () => void): () => void {
  window.addEventListener("hashchange", onChange);
  window.addEventListener(SELECT_EVENT, onChange);
  return () => {
    window.removeEventListener("hashchange", onChange);
    window.removeEventListener(SELECT_EVENT, onChange);
  };
}

function hashSnapshot(): string {
  const raw = window.location.hash.slice(1);
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

function serverHash(): string {
  return "";
}

export function viewForHash(
  views: readonly Pick<EvalView, "id" | "anchors">[],
  hash: string,
): string | undefined {
  if (hash === "") return undefined;
  return views.find((view) => view.id === hash || view.anchors?.includes(hash) === true)?.id;
}

const tabId = (id: string) => `evals-tab-${id}`;
const panelId = (id: string) => `evals-panel-${id}`;

export function EvalTabs({ label, views }: { label: string; views: readonly EvalView[] }) {
  const hash = useSyncExternalStore(subscribe, hashSnapshot, serverHash);
  const matched = viewForHash(views, hash);
  const active = matched ?? views[0]?.id;
  const listRef = useRef<HTMLDivElement>(null);
  const tabRefs = useRef(new Map<string, HTMLButtonElement>());
  const handled = useRef("");
  const fromTab = useRef(false);

  useEffect(() => {
    const list = listRef.current;
    const tab = active === undefined ? undefined : tabRefs.current.get(active);
    if (list === null || tab === undefined) return;
    const track = list.getBoundingClientRect();
    const box = tab.getBoundingClientRect();
    if (box.left < track.left) list.scrollLeft -= track.left - box.left + 8;
    else if (box.right > track.right) list.scrollLeft += box.right - track.right + 8;
  }, [active]);

  useEffect(() => {
    if (matched === undefined || hash === handled.current) return;
    const initial = handled.current === "";
    handled.current = hash;
    if (fromTab.current) {
      fromTab.current = false;
      return;
    }
    const target =
      hash === matched
        ? listRef.current
        : (document.getElementById(hash)?.closest("section") ?? null);
    target?.scrollIntoView({ block: "start", behavior: initial ? "instant" : "auto" });
  }, [hash, matched]);

  const select = (id: string) => {
    if (id === hash) return;
    fromTab.current = true;
    window.history.replaceState(null, "", `#${id}`);
    window.dispatchEvent(new Event(SELECT_EVENT));
  };

  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const last = views.length - 1;
    const next =
      event.key === "ArrowRight"
        ? index === last
          ? 0
          : index + 1
        : event.key === "ArrowLeft"
          ? index === 0
            ? last
            : index - 1
          : event.key === "Home"
            ? 0
            : event.key === "End"
              ? last
              : null;
    const view = next === null ? undefined : views[next];
    if (view === undefined) return;
    event.preventDefault();
    select(view.id);
    tabRefs.current.get(view.id)?.focus();
  };

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <div
        ref={listRef}
        role="tablist"
        aria-label={label}
        className="tablist w-fit scroll-mt-[calc(var(--shell-top)+1rem)] scroll-px-1"
      >
        {views.map((view, index) => {
          const selected = view.id === active;
          return (
            <button
              key={view.id}
              ref={(node) => {
                if (node === null) tabRefs.current.delete(view.id);
                else tabRefs.current.set(view.id, node);
              }}
              id={tabId(view.id)}
              type="button"
              role="tab"
              aria-selected={selected}
              aria-controls={panelId(view.id)}
              tabIndex={selected ? 0 : -1}
              onClick={() => {
                select(view.id);
              }}
              onKeyDown={(event) => {
                onKeyDown(event, index);
              }}
              className="tab focus-visible:-outline-offset-2"
            >
              {view.label}
            </button>
          );
        })}
      </div>
      {views.map((view) => (
        <div
          key={view.id}
          id={panelId(view.id)}
          role="tabpanel"
          aria-labelledby={tabId(view.id)}
          tabIndex={0}
          hidden={view.id !== active}
          className="flex min-w-0 flex-col gap-10 rounded-lg focus-visible:outline-offset-4 motion-safe:animate-fade-in"
        >
          {view.panel}
        </div>
      ))}
    </div>
  );
}
