"use client";

import { studioPath } from "@delegate/studio";
import Link from "next/link";

import { ProjectIcon } from "@/components/studio/project-preview";
import { useProjectList } from "@/components/studio/use-project-list";
import { projectEntries } from "@/lib/studio/project-list-store";
import { cn } from "@/lib/utils";

const SHOWN = 5;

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
  const { state } = useProjectList();
  if (state.kind !== "ready") return null;
  const recent = projectEntries(state.list).slice(0, SHOWN);
  if (recent.length === 0) return null;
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
                    brand={project.tier === "kit" ? (project.card?.brand ?? null) : null}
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
                <span className="min-w-0 flex-1 truncate">{project.name}</span>
                {project.tier === "code" ? (
                  <span className="shrink-0 text-2xs text-text-subtle">Code</span>
                ) : null}
              </Link>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
