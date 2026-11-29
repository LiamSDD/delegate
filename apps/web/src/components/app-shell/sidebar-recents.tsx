"use client";

import { studioPath, type ProjectCard, type ProjectList } from "@delegate/studio";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";

import { ProjectIcon } from "@/components/studio/project-preview";
import { createStudioClient } from "@/lib/studio/api-client";
import { cn } from "@/lib/utils";

const SHOWN = 5;

type Recent = Pick<ProjectList["projects"][number], "id" | "name" | "updatedAt" | "activeRunId"> & {
  brand: ProjectCard["brand"];
};

function fallbackInitials(name: string): string {
  const letters = name
    .split(/\s+/)
    .map((word) => word.replace(/[^\p{L}\p{N}]/gu, "").charAt(0))
    .filter((letter) => letter !== "")
    .slice(0, 2)
    .join("");
  return letters === "" ? "·" : letters.toLocaleUpperCase("en-GB");
}

export function SidebarRecents({
  pathname,
  onNavigate,
}: {
  pathname: string;
  onNavigate?: (() => void) | undefined;
}) {
  const client = useMemo(() => createStudioClient(), []);
  const [recent, setRecent] = useState<readonly Recent[] | null>(null);

  useEffect(() => {
    let live = true;
    void client.listProjects().then((result) => {
      if (!live || !result.ok) return;
      setRecent(
        [...result.data.projects]
          .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
          .slice(0, SHOWN)
          .map((project) => ({
            id: project.id,
            name: project.name,
            updatedAt: project.updatedAt,
            activeRunId: project.activeRunId,
            brand: result.data.cards?.[project.id]?.brand ?? null,
          })),
      );
    });
    return () => {
      live = false;
    };
  }, [client, pathname]);

  if (recent === null || recent.length === 0) return null;
  return (
    <div className="mt-5 flex flex-col gap-1 collapsed:lg:hidden">
      <p className="px-2.5 pb-1 text-2xs font-medium text-text-subtle">Recent</p>
      <ul className="flex flex-col gap-0.5">
        {recent.map((project) => {
          const href = studioPath(project.id);
          const active = pathname === href || pathname.startsWith(`${href}/`);
          return (
            <li key={project.id}>
              <Link
                href={href}
                {...(onNavigate === undefined ? {} : { onClick: onNavigate })}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "flex h-8 items-center gap-2.5 rounded-md px-2 text-sm transition-colors",
                  active
                    ? "bg-surface text-text shadow-xs ring-1 ring-border"
                    : "text-text-muted hover:bg-surface-3/60 hover:text-text",
                )}
              >
                <span className="relative shrink-0">
                  <ProjectIcon
                    brand={project.brand}
                    fallback={fallbackInitials(project.name)}
                    className="size-5 rounded-sm text-2xs"
                  />
                  {project.activeRunId === null ? null : (
                    <span
                      aria-hidden="true"
                      className="absolute -top-0.5 -right-0.5 size-2 rounded-full bg-accent ring-2 ring-canvas motion-safe:animate-pulse"
                    />
                  )}
                </span>
                <span className="min-w-0 truncate">{project.name}</span>
              </Link>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
