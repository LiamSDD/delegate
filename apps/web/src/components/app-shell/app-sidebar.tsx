"use client";

import { Menu, PanelLeftClose, PanelLeftOpen, Search, X } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";

import { useCommandPalette } from "@/components/command-palette";
import { Kbd } from "@/components/kbd";
import { Monogram } from "@/components/monogram";
import { NotificationBell } from "@/components/notifications/notifications";
import { useModifierLabel } from "@/components/platform";
import { ThemeToggle } from "@/components/theme-toggle";
import type { NavItem } from "@/lib/nav";
import { SIDEBAR_STORAGE_KEY } from "@/lib/sidebar";
import { cn } from "@/lib/utils";

import { isActive, isEditorPage, primaryLinks, secondaryLinks, type ShellLink } from "./nav-model";
import { SidebarRecents } from "./sidebar-recents";

interface ShellNavProps {
  items: readonly NavItem[];
  statusPage: boolean;
  version: string | null;
  workspaceName: string | null;
}

function subscribeToSidebar(onChange: () => void): () => void {
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["data-sidebar"],
  });
  return () => {
    observer.disconnect();
  };
}

function collapsedSnapshot(): boolean {
  return document.documentElement.dataset.sidebar === "collapsed";
}

function serverCollapsed(): boolean {
  return false;
}

function setCollapsed(next: boolean): void {
  const root = document.documentElement;
  if (next) root.dataset.sidebar = "collapsed";
  else delete root.dataset.sidebar;
  try {
    window.localStorage.setItem(SIDEBAR_STORAGE_KEY, next ? "collapsed" : "expanded");
  } catch {
    return;
  }
}

function Brand({ onNavigate }: { onNavigate?: (() => void) | undefined }) {
  return (
    <Link
      href="/"
      {...(onNavigate === undefined ? {} : { onClick: onNavigate })}
      aria-label="Delegate, home"
      className="flex h-9 min-w-0 items-center gap-2.5 rounded-md px-2 transition-colors hover:bg-surface-3/60"
    >
      <Monogram className="size-5" />
      <span className="truncate font-serif text-lg leading-none font-medium tracking-heading collapsed:lg:hidden">
        Delegate
      </span>
    </Link>
  );
}

function SearchButton({ onOpen }: { onOpen?: (() => void) | undefined }) {
  const { open } = useCommandPalette();
  const modifier = useModifierLabel();
  return (
    <button
      type="button"
      onClick={() => {
        onOpen?.();
        open();
      }}
      aria-label="Search projects, runs, agents, settings and docs"
      aria-keyshortcuts="Meta+K Control+K"
      title="Search"
      className="flex h-9 w-full items-center gap-2.5 rounded-md border border-border bg-surface px-2.5 text-sm text-text-subtle shadow-xs transition-colors hover:border-border-strong hover:text-text collapsed:lg:justify-center collapsed:lg:px-0"
    >
      <Search className="size-4 shrink-0" strokeWidth={1.75} aria-hidden="true" />
      <span className="flex-1 text-left collapsed:lg:hidden">Search</span>
      <span className="flex items-center gap-0.5 collapsed:lg:hidden" aria-hidden="true">
        <Kbd>{modifier}</Kbd>
        <Kbd>K</Kbd>
      </span>
    </button>
  );
}

function NavLink({
  link,
  pathname,
  onNavigate,
}: {
  link: ShellLink;
  pathname: string;
  onNavigate?: (() => void) | undefined;
}) {
  const active = isActive(pathname, link);
  const Icon = link.icon;
  return (
    <li>
      <Link
        href={link.href}
        {...(onNavigate === undefined ? {} : { onClick: onNavigate })}
        aria-current={active ? "page" : undefined}
        title={link.label}
        className={cn(
          "group flex h-9 items-center gap-2.5 rounded-md px-2.5 text-sm font-medium transition-colors collapsed:lg:justify-center collapsed:lg:px-0",
          active
            ? "bg-surface text-text shadow-xs ring-1 ring-border"
            : "text-text-muted hover:bg-surface-3/60 hover:text-text",
        )}
      >
        <Icon
          className={cn(
            "size-4 shrink-0 transition-colors",
            active ? "text-text" : "text-text-subtle group-hover:text-text",
          )}
          strokeWidth={1.75}
          aria-hidden="true"
        />
        <span className="truncate collapsed:lg:sr-only">{link.label}</span>
      </Link>
    </li>
  );
}

function WorkspaceLine({
  name,
  version,
  onNavigate,
}: {
  name: string | null;
  version: string | null;
  onNavigate?: (() => void) | undefined;
}) {
  const tagline = version === null ? "$0, keyless" : `v${version} · $0, keyless`;
  if (name === null)
    return (
      <span className="truncate pl-1 text-2xs text-text-subtle tabular collapsed:lg:hidden">
        {tagline}
      </span>
    );
  return (
    <Link
      href="/settings/workspace"
      {...(onNavigate === undefined ? {} : { onClick: onNavigate })}
      title={`Workspace: ${name}. ${tagline}`}
      className="flex min-w-0 flex-col rounded-md px-1 py-0.5 transition-colors hover:bg-surface-3/60 collapsed:lg:hidden"
    >
      <span className="truncate text-xs font-medium text-text">{name}</span>
      <span className="truncate text-2xs text-text-subtle tabular">{tagline}</span>
    </Link>
  );
}

function ShellNav({
  items,
  statusPage,
  version,
  workspaceName,
  onNavigate,
  pathname,
}: ShellNavProps & { onNavigate?: (() => void) | undefined; pathname: string }) {
  return (
    <>
      <div className="px-3 pt-3">
        <SearchButton onOpen={onNavigate} />
      </div>
      <nav aria-label="Primary" className="flex min-h-0 flex-1 flex-col overflow-y-auto px-3 py-4">
        <ul className="flex flex-col gap-0.5">
          {primaryLinks(items).map((link) => (
            <NavLink key={link.href} link={link} pathname={pathname} onNavigate={onNavigate} />
          ))}
        </ul>
        {items.some((item) => item.href === "/studio") ? (
          <SidebarRecents pathname={pathname} onNavigate={onNavigate} />
        ) : null}
        <ul className="mt-auto flex flex-col gap-0.5 pt-6">
          {secondaryLinks(statusPage).map((link) => (
            <NavLink key={link.href} link={link} pathname={pathname} onNavigate={onNavigate} />
          ))}
        </ul>
      </nav>
      <div className="flex items-center justify-between gap-2 border-t border-border px-3 py-2.5 collapsed:lg:flex-col">
        <WorkspaceLine name={workspaceName} version={version} onNavigate={onNavigate} />
        <ThemeToggle />
      </div>
    </>
  );
}

export function AppSidebar(props: ShellNavProps) {
  const pathname = usePathname();
  const collapsed = useSyncExternalStore(subscribeToSidebar, collapsedSnapshot, serverCollapsed);
  if (isEditorPage(pathname)) return null;
  return (
    <aside
      data-print="hide"
      aria-label="Sidebar"
      className="sticky top-0 hidden h-dvh w-(--sidebar-width) shrink-0 flex-col transition-[width] duration-200 ease-standard lg:flex collapsed:lg:w-(--sidebar-collapsed-width)"
    >
      <div className="flex items-center justify-between gap-1 px-3 pt-3 collapsed:lg:flex-col collapsed:lg:items-center">
        <Brand />
        <span className="flex items-center gap-0.5 collapsed:lg:flex-col">
          <NotificationBell />
          <button
            type="button"
            onClick={() => {
              setCollapsed(!collapsed);
            }}
            aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            aria-expanded={!collapsed}
            title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            className="btn btn-ghost btn-sm btn-icon"
          >
            {collapsed ? (
              <PanelLeftOpen strokeWidth={1.75} aria-hidden="true" />
            ) : (
              <PanelLeftClose strokeWidth={1.75} aria-hidden="true" />
            )}
          </button>
        </span>
      </div>
      <ShellNav {...props} pathname={pathname} />
    </aside>
  );
}

export function MobileBar(props: ShellNavProps) {
  const pathname = usePathname();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  const { open: openPalette } = useCommandPalette();

  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog === null) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  const close = () => {
    setOpen(false);
  };

  if (isEditorPage(pathname)) return null;
  return (
    <header
      data-print="hide"
      className="sticky top-0 z-40 flex h-14 items-center gap-1 border-b border-border bg-canvas px-2 lg:hidden"
    >
      <button
        type="button"
        onClick={() => {
          setOpen(true);
        }}
        aria-label="Open navigation"
        aria-expanded={open}
        className="btn btn-ghost btn-icon"
      >
        <Menu strokeWidth={1.75} aria-hidden="true" />
      </button>
      <Brand />
      <NotificationBell align="end" className="ml-auto" />
      <button
        type="button"
        onClick={openPalette}
        aria-label="Search projects, runs, agents, settings and docs"
        className="btn btn-ghost btn-icon"
      >
        <Search strokeWidth={1.75} aria-hidden="true" />
      </button>
      <ThemeToggle />
      <dialog
        ref={dialogRef}
        aria-label="Navigation"
        onClose={close}
        onClick={(event) => {
          if (event.target === event.currentTarget) close();
        }}
        className="m-0 h-dvh max-h-dvh w-[min(20rem,86vw)] max-w-none border-r border-border bg-canvas p-0 text-text shadow-lg backdrop:bg-overlay open:flex open:animate-drawer-in open:flex-col"
      >
        <div className="flex items-center justify-between gap-2 px-3 pt-3">
          <Brand onNavigate={close} />
          <button
            type="button"
            onClick={close}
            aria-label="Close navigation"
            className="btn btn-ghost btn-sm btn-icon"
          >
            <X strokeWidth={1.75} aria-hidden="true" />
          </button>
        </div>
        {open ? <ShellNav {...props} pathname={pathname} onNavigate={close} /> : null}
      </dialog>
    </header>
  );
}
