import Link from "next/link";
import type { ReactNode } from "react";

import {
  INTEROP,
  type InteropFeature,
  isByokEnabled,
  isInteropEnabled,
  isStudioEnabled,
  isStudioSettingsEnabled,
  type ByokEnv,
  type InteropEnv,
  type StudioEnv,
} from "@/flags";
import { cn } from "@/lib/utils";

export { SettingsSection } from "./section";

export const SETTINGS_PAGES = [
  {
    href: "/settings",
    label: "Overview",
    summary: "The workspace this browser works in, how long its data is kept, and the theme.",
  },
  {
    href: "/settings/connections",
    label: "Connections",
    summary: "API tokens for Claude Code and Codex, your MCP servers and GitHub repositories.",
  },
  {
    href: "/settings/webhooks",
    label: "Webhooks",
    summary: "Outgoing webhooks for this workspace.",
  },
  {
    href: "/settings/policies",
    label: "Policies",
    summary: "The rules every tool call is checked against, and a dry run to test a call.",
  },
  {
    href: "/settings/data",
    label: "Data",
    summary: "Export everything this workspace holds, or delete it for good.",
  },
  {
    href: "/settings/automation",
    label: "Automation",
    summary: "What may be approved without asking: mission plans and chosen connector tools.",
  },
] as const;

export const MODELS_SETTINGS_PAGE = {
  href: "/settings/models",
  label: "Models",
  summary: "Your own API keys for any provider, which model each role uses, and spend limits.",
} as const;

export const WORKSPACE_SETTINGS_PAGE = {
  href: "/settings/workspace",
  label: "Workspace",
  summary: "The workspace's name and instructions, skills for Studio prompts, and your data.",
} as const;

export const INTEGRATIONS_SETTINGS_PAGE = {
  href: "/settings/integrations",
  label: "Integrations",
  summary: "Setup for n8n, OpenClaw, Cursor, Copilot Studio and the other agent builders.",
} as const;

export const HOSTING_SETTINGS_PAGE = {
  href: "/settings/hosting",
  label: "Hosting",
  summary: "Connect your own Vercel account so each project can go live at a permanent address.",
} as const;

export function visibleSettingsPages(
  env: ByokEnv & InteropEnv & StudioEnv = process.env,
  interop: Readonly<Record<InteropFeature, boolean>> = INTEROP,
): readonly { href: string; label: string; summary: string }[] {
  const [overview, connections, ...rest] = SETTINGS_PAGES;
  const integrations = isInteropEnabled("integrationsPage", env, interop)
    ? [INTEGRATIONS_SETTINGS_PAGE]
    : [];
  return [
    overview,
    ...(isByokEnabled(env) ? [MODELS_SETTINGS_PAGE] : []),
    ...(isStudioSettingsEnabled(env, "workspaceSettings") ? [WORKSPACE_SETTINGS_PAGE] : []),
    connections,
    ...(isStudioEnabled(env, "hosting") ? [HOSTING_SETTINGS_PAGE] : []),
    ...integrations,
    ...rest,
  ];
}

export type SettingsHref = (typeof SETTINGS_PAGES)[number]["href"];

export type SettingsNavHref =
  | SettingsHref
  | (typeof MODELS_SETTINGS_PAGE)["href"]
  | (typeof WORKSPACE_SETTINGS_PAGE)["href"]
  | (typeof INTEGRATIONS_SETTINGS_PAGE)["href"]
  | (typeof HOSTING_SETTINGS_PAGE)["href"];

function SettingsNav({ current }: { current?: SettingsNavHref | undefined }) {
  return (
    <nav
      aria-label="Settings sections"
      className="-mx-4 min-w-0 overflow-x-auto border-b border-border px-4 sm:-mx-6 sm:px-6 lg:mx-0 lg:overflow-visible lg:border-b-0 lg:px-0"
    >
      <div className="flex flex-col gap-2 lg:sticky lg:top-24">
        <p className="eyebrow hidden px-2.5 lg:block">Settings</p>
        <ul className="flex w-max gap-1 pb-3 lg:w-auto lg:flex-col lg:gap-0.5 lg:pb-0">
          {visibleSettingsPages().map((entry) => (
            <li key={entry.href}>
              <Link
                href={entry.href}
                aria-current={entry.href === current ? "page" : undefined}
                className="tab lg:flex lg:w-full"
              >
                {entry.label}
              </Link>
            </li>
          ))}
        </ul>
      </div>
    </nav>
  );
}

export function SettingsShell({
  current,
  busy = false,
  wide = false,
  children,
}: {
  current?: SettingsNavHref;
  busy?: boolean;
  wide?: boolean;
  children: ReactNode;
}) {
  return (
    <div aria-busy={busy ? "true" : undefined} className="page py-8 sm:py-10">
      <div className="grid min-w-0 grid-cols-1 gap-6 lg:grid-cols-[11rem_minmax(0,1fr)] lg:gap-12">
        <SettingsNav current={current} />
        <div className={cn("flex min-w-0 flex-col gap-8", wide ? null : "max-w-3xl")}>
          {children}
        </div>
      </div>
    </div>
  );
}

export function SettingsFrame({
  current,
  title,
  summary,
  busy = false,
  wide = false,
  children,
}: {
  current: SettingsNavHref;
  title: string;
  summary: ReactNode;
  busy?: boolean;
  wide?: boolean;
  children: ReactNode;
}) {
  return (
    <SettingsShell current={current} busy={busy} wide={wide}>
      <header className="flex max-w-2xl min-w-0 flex-col gap-2">
        <h1 className="font-serif text-display-sm tracking-display text-balance break-words">
          {title}
        </h1>
        <div className="flex flex-col gap-2 text-sm text-text-muted text-pretty">
          {typeof summary === "string" ? <p>{summary}</p> : summary}
        </div>
      </header>
      {children}
    </SettingsShell>
  );
}

export function SettingsLoading({
  current,
  title,
  summary,
  reading,
  sections,
}: {
  current: SettingsHref;
  title: string;
  summary: string;
  reading: string;
  sections: readonly string[];
}) {
  return (
    <SettingsFrame current={current} title={title} summary={summary} busy>
      <p role="status" className="text-sm text-text-subtle">
        {reading}
      </p>
      {sections.map((section) => (
        <section key={section} className="flex flex-col gap-4 border-t border-border pt-6">
          <h2 className="text-sm font-medium text-text">{section}</h2>
          <div aria-hidden="true" className="card flex flex-col gap-2 p-4">
            <span className="skeleton h-4 w-32" />
            <span className="skeleton h-4 w-2/3" />
          </div>
        </section>
      ))}
    </SettingsFrame>
  );
}
