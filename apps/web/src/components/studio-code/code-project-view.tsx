"use client";

import type { CodeTemplateId } from "@delegate/studio";
import { Code2, Database, FolderOpen, Plug, Rocket, Users } from "lucide-react";
import Link from "next/link";
import { useState } from "react";

import { STUDIO_SETTINGS } from "@/flags";
import type { CodeHead, CodeProjectPage } from "@/server/studio/code-project-page";

import { actionButton } from "../run/primitives";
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
    <div className="mx-auto flex max-w-content flex-col gap-10 px-4 pt-10 pb-24 md:px-6 md:pt-16">
      <header className="flex flex-col gap-3">
        <p className="font-mono text-2xs tracking-label text-text-subtle uppercase">
          {CODE_PROJECT_COPY.eyebrow} · {CODE_TEMPLATE_LABELS[project.templateId]}
        </p>
        <h1 className="font-serif text-display-sm tracking-display text-balance">{project.name}</h1>
        <p className="text-md text-text-muted">{headLine(head)}</p>
        <div className="flex flex-wrap items-center gap-2">
          {hosting && hostedApps && head !== null ? (
            <HostButton tier="code" projectId={project.id} />
          ) : null}
          {project.activeRunId === null ? null : (
            <Link href={`/runs/${project.activeRunId}`} className={actionButton}>
              {CODE_PROJECT_COPY.followBuild}
            </Link>
          )}
          <Link href="/studio" className={actionButton}>
            {CODE_PROJECT_COPY.allProjects}
          </Link>
        </div>
      </header>
      {active === null ? null : (
        <section aria-label={CODE_PROJECT_COPY.tabsLabel} className="flex min-w-0 flex-col gap-5">
          <div className="border-b border-border">
            <StudioTabs
              group="code-project"
              label={CODE_PROJECT_COPY.tabsLabel}
              items={tabs}
              active={active}
              onChange={setChosen}
            />
          </div>
          {tabs.map((tab) => (
            <StudioTabPanel
              key={tab.id}
              group="code-project"
              id={tab.id}
              active={active === tab.id}
              className="flex min-w-0 max-w-3xl flex-col gap-4"
            >
              {tab.id === "deploy" ? (
                <>
                  <h2 className="flex items-center gap-2 text-sm text-text">
                    <Rocket className="size-4 text-text-subtle" aria-hidden="true" />
                    {CODE_PROJECT_COPY.deploy}
                  </h2>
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
                </>
              ) : tab.id === "settings" ? (
                <>
                  <h2 className="text-sm text-text">Settings</h2>
                  <ProjectSettingsPanel projectId={project.id} />
                </>
              ) : tab.id === "database" ? (
                <>
                  <h2 className="flex items-center gap-2 text-sm text-text">
                    <Database className="size-4 text-text-subtle" aria-hidden="true" />
                    {CODE_PROJECT_COPY.database}
                  </h2>
                  <p className="text-sm text-text-muted text-pretty">
                    {CODE_PROJECT_COPY.databaseIntro}
                  </p>
                  <DatabasePanel projectId={project.id} />
                </>
              ) : tab.id === "users" ? (
                <>
                  <h2 className="flex items-center gap-2 text-sm text-text">
                    <Users className="size-4 text-text-subtle" aria-hidden="true" />
                    {CODE_PROJECT_COPY.users}
                  </h2>
                  <p className="text-sm text-text-muted text-pretty">
                    {CODE_PROJECT_COPY.usersIntro}
                  </p>
                  <UsersPanel projectId={project.id} />
                </>
              ) : tab.id === "storage" ? (
                <>
                  <h2 className="flex items-center gap-2 text-sm text-text">
                    <FolderOpen className="size-4 text-text-subtle" aria-hidden="true" />
                    {CODE_PROJECT_COPY.storage}
                  </h2>
                  <p className="text-sm text-text-muted text-pretty">
                    {CODE_PROJECT_COPY.storageIntro}
                  </p>
                  <StoragePanel projectId={project.id} />
                </>
              ) : tab.id === "integrations" ? (
                <>
                  <h2 className="flex items-center gap-2 text-sm text-text">
                    <Plug className="size-4 text-text-subtle" aria-hidden="true" />
                    {CODE_PROJECT_COPY.integrations}
                  </h2>
                  <p className="text-sm text-text-muted text-pretty">
                    {CODE_PROJECT_COPY.integrationsIntro}
                  </p>
                  <IntegrationsPanel projectId={project.id} />
                </>
              ) : (
                <>
                  <h2 className="flex items-center gap-2 text-sm text-text">
                    <Code2 className="size-4 text-text-subtle" aria-hidden="true" />
                    {EMBED_PANEL_COPY.title}
                  </h2>
                  <EmbedPanel
                    projectId={project.id}
                    versionId={embed.versionId}
                    kind={embed.kind}
                  />
                </>
              )}
            </StudioTabPanel>
          ))}
        </section>
      )}
    </div>
  );
}
