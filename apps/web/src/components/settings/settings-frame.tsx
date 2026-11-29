import Link from "next/link";
import type { ReactNode } from "react";

import { PageHeader, PageShell } from "@/components/ui/page";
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
    summary: "A signed POST to your HTTPS endpoint when a run finishes or needs your approval.",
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

export const USAGE_SETTINGS_PAGE = {
  href: "/settings/usage",
  label: "Usage",
  summary: "Runs, model calls, tokens, fallbacks and run time, per project and per model.",
} as const;

export const NOTIFICATIONS_SETTINGS_PAGE = {
  href: "/settings/notifications",
  label: "Notifications",
  summary: "Which finished builds, waiting approvals and failed runs the bell shows, per browser.",
} as const;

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
    USAGE_SETTINGS_PAGE,
    NOTIFICATIONS_SETTINGS_PAGE,
    connections,
    ...(isStudioEnabled(env, "hosting") ? [HOSTING_SETTINGS_PAGE] : []),
    ...integrations,
    ...rest,
  ];
}

export type SettingsHref = (typeof SETTINGS_PAGES)[number]["href"];

export type SettingsNavHref =
  | SettingsHref
  | (typeof USAGE_SETTINGS_PAGE)["href"]
  | (typeof NOTIFICATIONS_SETTINGS_PAGE)["href"]
  | (typeof MODELS_SETTINGS_PAGE)["href"]
  | (typeof WORKSPACE_SETTINGS_PAGE)["href"]
  | (typeof INTEGRATIONS_SETTINGS_PAGE)["href"]
  | (typeof HOSTING_SETTINGS_PAGE)["href"];

function SettingsNav({ current }: { current?: SettingsNavHref | undefined }) {
  return (
    <nav aria-label="Settings sections" className="min-w-0 lg:sticky lg:top-6 lg:self-start">
      <p className="eyebrow hidden px-3 pb-2 lg:block">Settings</p>
      <ul className="tablist w-fit lg:w-auto lg:flex-col lg:items-stretch lg:gap-0.5 lg:overflow-visible lg:bg-transparent lg:p-0">
        {visibleSettingsPages().map((entry) => (
          <li key={entry.href} className="shrink-0">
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
    <PageShell>
      <div
        aria-busy={busy ? "true" : undefined}
        className="grid min-w-0 grid-cols-1 gap-6 lg:grid-cols-[13rem_minmax(0,1fr)] lg:gap-10 xl:gap-14"
      >
        <SettingsNav current={current} />
        <div className={cn("@container flex min-w-0 flex-col gap-6", wide ? null : "max-w-3xl")}>
          {children}
        </div>
      </div>
    </PageShell>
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
      <PageHeader
        className="pb-2"
        title={title}
        description={
          typeof summary === "string" ? (
            <p>{summary}</p>
          ) : (
            <div className="flex flex-col gap-2">{summary}</div>
          )
        }
      />
      {children}
    </SettingsShell>
  );
}

export function SettingsSkeletonCard({ title }: { title?: string }) {
  return (
    <section aria-hidden="true" className="card flex min-w-0 flex-col">
      <div className="flex flex-col gap-2 px-4 pt-4 pb-4 sm:px-5 sm:pt-5">
        {title === undefined ? (
          <span className="skeleton h-4 w-40" />
        ) : (
          <h2 className="title-card">{title}</h2>
        )}
        <span className="skeleton h-3.5 w-3/4" />
      </div>
      <div className="flex flex-col gap-3 px-4 pb-4 sm:px-5 sm:pb-5">
        <span className="skeleton h-9 w-full" />
        <span className="skeleton h-9 w-2/3" />
      </div>
      <div className="flex justify-end rounded-b-lg border-t border-border bg-surface-2/50 px-4 py-3 sm:px-5">
        <span className="skeleton h-9 w-24 rounded-md" />
      </div>
    </section>
  );
}

export function SettingsLoading({
  current,
  title,
  summary,
  reading,
  sections,
}: {
  current: SettingsNavHref;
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
        <SettingsSkeletonCard key={section} title={section} />
      ))}
    </SettingsFrame>
  );
}
