"use client";

import type { CodeTemplateId } from "@delegate/studio";
import Link from "next/link";
import { useState } from "react";

import { PageHeader, PageShell, Section } from "@/components/ui/page";
import { STUDIO_SETTINGS } from "@/flags";
import { cn } from "@/lib/utils";
import type { CodeHead, CodeProjectPage } from "@/server/studio/code-project-page";

import { DatabasePanel } from "../studio/database-panel";
import { EMBED_PANEL_COPY, EmbedPanel } from "../studio/embed-panel";
import { DeployPanel } from "../studio-hosting/deploy-panel";
import { HostButton, HostedAppNotes } from "../studio-hosting/host-panel";
import { AutoDeployNotes } from "../studio-hosting/thread-notes";
import { ProjectSettingsPanel } from "../studio/project-settings-tab";
import { IntegrationsPanel } from "../studio/integrations-panel";
import { StoragePanel } from "../studio/storage-panel";
import { StudioTabPanel, StudioTabs, type TabItem } from "../studio/tabs";
import { UsersPanel } from "../studio/users-panel";

export const CODE_TEMPLATE_LABELS: Readonly<Record<CodeTemplateId, string>> = {
  "vite-react": "Vite and React",
  "next-app": "Next.js",
  "next-fullstack": "Next.js with a database",
  "node-api": "Node.js API",
  "node-cli": "Node.js command-line tool",
  "browser-extension": "Browser extension",
};

export const CODE_PROJECT_COPY = {
  eyebrow: "Code project",
  noVersion: "No version yet.",
  followBuild: "Follow the build",
  allProjects: "All projects",
  deploy: "Preview and deploy",
  tabsLabel: "Project tools",
  database: "Database",
  databaseIntro:
    "Tables hosted by Delegate for this project. The app reaches them through the Data API with a project key.",
  users: "Users",
  usersIntro:
    "People who sign up in the app. Tables and buckets can keep each person's rows and files to themselves.",
  storage: "Storage",
  storageIntro:
    "Files hosted by Delegate for this project. Public buckets give each file a link anyone can open.",
  integrations: "Integrations",
  integrationsIntro:
    "Services the app calls on the server. Their keys are saved for this project's builds and deploys.",
} as const;

type CodeTab = "deploy" | "database" | "users" | "storage" | "integrations" | "embed" | "settings";

const HEAD_BADGE: Readonly<Record<CodeHead["status"], string>> = {
  scaffold: "",
  verified: "badge-success",
  partial: "badge-warning",
  failed: "badge-danger",
};

function headLine(head: CodeHead | null): string {
  if (head === null) return CODE_PROJECT_COPY.noVersion;
  const label = `Version ${String(head.number)}`;
  if (head.status === "verified") return `${label}: built, checks passed.`;
  if (head.status === "partial") return `${label}: built, some checks still open.`;
  if (head.status === "failed") return `${label}: the build failed.`;
  return `${label}: the starting template, not built yet.`;
}

export function CodeProjectView({
  page,
  embeds,
  hosting = false,
  data = false,
  users = false,
  storage = false,
  integrations = false,
  hostedApps = false,
}: {
  page: CodeProjectPage;
  embeds: boolean;
  hosting?: boolean;
  data?: boolean;
  users?: boolean;
  storage?: boolean;
  integrations?: boolean;
  hostedApps?: boolean;
}) {
  const { project, head, embed } = page;
  const tabs: TabItem<CodeTab>[] = [
    ...(hosting ? [{ id: "deploy", label: CODE_PROJECT_COPY.deploy } as const] : []),
    ...(data ? [{ id: "database", label: CODE_PROJECT_COPY.database } as const] : []),
    ...(users ? [{ id: "users", label: CODE_PROJECT_COPY.users } as const] : []),
    ...(storage ? [{ id: "storage", label: CODE_PROJECT_COPY.storage } as const] : []),
    ...(integrations
      ? [{ id: "integrations", label: CODE_PROJECT_COPY.integrations } as const]
      : []),
    ...(embeds ? [{ id: "embed", label: EMBED_PANEL_COPY.title } as const] : []),
    ...(STUDIO_SETTINGS.projectSettings ? [{ id: "settings", label: "Settings" } as const] : []),
  ];
  const [chosen, setChosen] = useState<CodeTab | null>(null);
  const active = tabs.find((tab) => tab.id === chosen)?.id ?? tabs[0]?.id ?? null;
  return (
    <PageShell>
      <PageHeader
        eyebrow={
          <>
            {CODE_PROJECT_COPY.eyebrow} · {CODE_TEMPLATE_LABELS[project.templateId]}
          </>
        }
        title={project.name}
        description={
          <span className="inline-flex flex-wrap items-center gap-2">
            {head === null ? null : (
              <span className={cn("badge", HEAD_BADGE[head.status])}>{head.status}</span>
            )}
            <span>{headLine(head)}</span>
          </span>
        }
        actions={
          <>
            {hosting && hostedApps && head !== null ? (
              <HostButton tier="code" projectId={project.id} />
            ) : null}
            {project.activeRunId === null ? null : (
              <Link href={`/runs/${project.activeRunId}`} className="btn btn-secondary btn-sm">
                {CODE_PROJECT_COPY.followBuild}
              </Link>
            )}
            <Link href="/projects" className="btn btn-ghost btn-sm">
              {CODE_PROJECT_COPY.allProjects}
            </Link>
          </>
        }
      />
      {active === null ? null : (
        <section aria-label={CODE_PROJECT_COPY.tabsLabel} className="flex min-w-0 flex-col gap-6">
          <StudioTabs
            group="code-project"
            label={CODE_PROJECT_COPY.tabsLabel}
            items={tabs}
            active={active}
            onChange={setChosen}
            className="tablist self-start"
          />
          {tabs.map((tab) => (
            <StudioTabPanel
              key={tab.id}
              group="code-project"
              id={tab.id}
              active={active === tab.id}
              className="min-w-0 max-w-4xl"
            >
              {tab.id === "deploy" ? (
                <Section title={CODE_PROJECT_COPY.deploy}>
                  <AutoDeployNotes
                    tier="code"
                    projectId={project.id}
                    refreshKey={head?.id ?? null}
                  />
                  {hostedApps ? (
                    <HostedAppNotes
                      tier="code"
                      projectId={project.id}
                      refreshKey={head?.id ?? null}
                    />
                  ) : null}
                  <DeployPanel tier="code" projectId={project.id} hostedApps={hostedApps} />
                </Section>
              ) : tab.id === "settings" ? (
                <Section title="Settings">
                  <ProjectSettingsPanel projectId={project.id} />
                </Section>
              ) : tab.id === "database" ? (
                <Section
                  title={CODE_PROJECT_COPY.database}
                  description={CODE_PROJECT_COPY.databaseIntro}
                >
                  <DatabasePanel projectId={project.id} />
                </Section>
              ) : tab.id === "users" ? (
                <Section title={CODE_PROJECT_COPY.users} description={CODE_PROJECT_COPY.usersIntro}>
                  <UsersPanel projectId={project.id} />
                </Section>
              ) : tab.id === "storage" ? (
                <Section
                  title={CODE_PROJECT_COPY.storage}
                  description={CODE_PROJECT_COPY.storageIntro}
                >
                  <StoragePanel projectId={project.id} />
                </Section>
              ) : tab.id === "integrations" ? (
                <Section
                  title={CODE_PROJECT_COPY.integrations}
                  description={CODE_PROJECT_COPY.integrationsIntro}
                >
                  <IntegrationsPanel projectId={project.id} />
                </Section>
              ) : (
                <Section title={EMBED_PANEL_COPY.title}>
                  <EmbedPanel
                    projectId={project.id}
                    versionId={embed.versionId}
                    kind={embed.kind}
                  />
                </Section>
              )}
            </StudioTabPanel>
          ))}
        </section>
      )}
    </PageShell>
  );
}
