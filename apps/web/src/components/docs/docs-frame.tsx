"use client";

import { Menu, X } from "lucide-react";
import { usePathname } from "next/navigation";
import { type ReactNode, useEffect, useRef, useState } from "react";

import type { NavSection } from "@/lib/docs/registry";

import { DocsNav, findNavItem } from "./docs-nav";
import { DocsSearchButton, DocsSearchProvider } from "./docs-search";

const SITE_HEADER_SELECTOR = "body > header";

function useHeaderOffset() {
  const rootRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const root = rootRef.current;
    const header = document.querySelector<HTMLElement>(SITE_HEADER_SELECTOR);
    if (root === null || header === null) return;
    const apply = () => {
      root.style.setProperty(
        "--docs-top",
        `${Math.round(header.getBoundingClientRect().height)}px`,
      );
    };
    apply();
    const observer = new ResizeObserver(apply);
    observer.observe(header);
    return () => {
      observer.disconnect();
    };
  }, []);
  return rootRef;
}

function Drawer({ sections, onClose }: { sections: readonly NavSection[]; onClose: () => void }) {
  const dialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog === null) return;
    const previouslyFocused =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    dialog.showModal();
    return () => {
      dialog.close();
      previouslyFocused?.focus();
    };
  }, []);

  return (
    <dialog
      ref={dialogRef}
      aria-label="Documentation menu"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
      className="fixed inset-y-0 left-0 m-0 h-dvh max-h-none w-[min(20rem,calc(100vw-3rem))] max-w-none overflow-y-auto overscroll-contain border-r border-border bg-bg p-0 text-text shadow-lg backdrop:bg-overlay open:animate-fade-in"
    >
      <div className="sticky top-0 z-10 flex h-14 items-center justify-between border-b border-border bg-bg pr-2 pl-4">
        <p className="font-serif text-lg tracking-heading">Docs</p>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close the documentation menu"
          className="btn btn-ghost btn-icon size-8"
        >
          <X className="size-4" strokeWidth={1.5} aria-hidden="true" />
        </button>
      </div>
      <div className="px-2 pt-4 pb-8">
        <DocsNav sections={sections} onNavigate={onClose} label="Documentation, menu" />
      </div>
    </dialog>
  );
}

function MobileBar({ sections }: { sections: readonly NavSection[] }) {
  const pathname = usePathname();
  const [drawer, setDrawer] = useState<{ at: string } | null>(null);
  const open = drawer !== null && drawer.at === pathname;
  const current = findNavItem(sections, pathname);
  return (
    <div
      data-print="hide"
      className="sticky top-[var(--docs-top)] z-30 -mx-4 flex h-11 items-center gap-1 border-b border-border bg-bg px-2 sm:-mx-6 sm:px-4 lg:hidden"
    >
      <button
        type="button"
        onClick={() => {
          setDrawer({ at: pathname });
        }}
        aria-haspopup="dialog"
        aria-expanded={open}
        className="btn btn-ghost btn-sm px-2 text-text"
      >
        <Menu className="size-4" strokeWidth={1.5} aria-hidden="true" />
        Menu
      </button>
      <p className="min-w-0 flex-1 truncate px-1 text-sm text-text-muted">
        {current === null ? (
          "Docs"
        ) : (
          <>
            <span className="text-text-subtle">{current.section.title}</span>
            <span aria-hidden="true" className="px-1.5 text-text-subtle">
              /
            </span>
            <span className="text-text">
              {current.parent === null ? current.item.label : `ADR ${current.item.prefix ?? ""}`}
            </span>
          </>
        )}
      </p>
      <DocsSearchButton compact />
      {open ? (
        <Drawer
          sections={sections}
          onClose={() => {
            setDrawer(null);
          }}
        />
      ) : null}
    </div>
  );
}

export function DocsFrame({
  sections,
  children,
}: {
  sections: readonly NavSection[];
  children: ReactNode;
}) {
  const rootRef = useHeaderOffset();
  return (
    <DocsSearchProvider>
      <div ref={rootRef} className="page [--docs-top:6.375rem] md:[--docs-top:3.5625rem]">
        <MobileBar sections={sections} />
        <div className="lg:grid lg:grid-cols-[15rem_minmax(0,1fr)] lg:gap-12">
          <aside
            data-print="hide"
            className="sticky top-[var(--docs-top)] hidden h-[calc(100dvh-var(--docs-top))] -ml-1 flex-col gap-6 overflow-y-auto overscroll-contain py-8 pr-2 pl-1 lg:flex"
          >
            <DocsSearchButton />
            <DocsNav sections={sections} />
          </aside>
          <div className="min-w-0 pt-8 pb-16 lg:pt-10">{children}</div>
        </div>
      </div>
    </DocsSearchProvider>
  );
}
