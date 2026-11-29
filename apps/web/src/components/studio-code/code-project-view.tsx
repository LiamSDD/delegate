import type { CodeTemplateId } from "@delegate/studio";
import { Code2, Rocket } from "lucide-react";
import Link from "next/link";

import { STUDIO_SETTINGS } from "@/flags";
import type { CodeHead, CodeProjectPage } from "@/server/studio/code-project-page";

import { actionButton } from "../run/primitives";
import { EMBED_PANEL_COPY, EmbedPanel } from "../studio/embed-panel";
import { DeployPanel } from "../studio-hosting/deploy-panel";
import { HostButton, HostedAppNotes } from "../studio-hosting/host-panel";
import { AutoDeployNotes } from "../studio-hosting/thread-notes";
import { ProjectSettingsPanel } from "../studio/project-settings-tab";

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
} as const;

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
  hostedApps = false,
}: {
  page: CodeProjectPage;
  embeds: boolean;
  hosting?: boolean;
  hostedApps?: boolean;
}) {
  const { project, head, embed } = page;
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
      {hosting ? (
        <section aria-labelledby="code-deploy-heading" className="flex max-w-3xl flex-col gap-4">
          <h2 id="code-deploy-heading" className="flex items-center gap-2 text-sm text-text">
            <Rocket className="size-4 text-text-subtle" aria-hidden="true" />
            {CODE_PROJECT_COPY.deploy}
          </h2>
          <AutoDeployNotes tier="code" projectId={project.id} refreshKey={head?.id ?? null} />
          {hostedApps ? (
            <HostedAppNotes tier="code" projectId={project.id} refreshKey={head?.id ?? null} />
          ) : null}
          <DeployPanel tier="code" projectId={project.id} hostedApps={hostedApps} />
        </section>
      ) : null}
      {embeds ? (
        <section aria-labelledby="code-embed-heading" className="flex max-w-2xl flex-col gap-4">
          <h2 id="code-embed-heading" className="flex items-center gap-2 text-sm text-text">
            <Code2 className="size-4 text-text-subtle" aria-hidden="true" />
            {EMBED_PANEL_COPY.title}
          </h2>
          <EmbedPanel projectId={project.id} versionId={embed.versionId} kind={embed.kind} />
        </section>
      ) : null}
      {STUDIO_SETTINGS.projectSettings ? (
        <section aria-labelledby="code-settings-heading" className="flex max-w-2xl flex-col gap-4">
          <h2 id="code-settings-heading" className="text-sm text-text">
            Settings
          </h2>
          <ProjectSettingsPanel projectId={project.id} />
        </section>
      ) : null}
    </div>
  );
}
