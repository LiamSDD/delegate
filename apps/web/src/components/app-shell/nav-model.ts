import {
  Activity,
  AppWindow,
  BookOpen,
  ChartNoAxesColumn,
  House,
  LayoutGrid,
  ListChecks,
  type LucideIcon,
  Settings,
  ShieldCheck,
  Target,
  Users,
  Workflow,
} from "lucide-react";

import type { NavItem } from "@/lib/nav";

export interface ShellLink {
  href: string;
  label: string;
  icon: LucideIcon;
  exact?: boolean;
  match?: (pathname: string) => boolean;
}

const PROJECT_PAGE = /^\/studio\/(?!agents(?:\/|$))[^/]+/;
const STUDIO_AGENT_PAGE = /^\/studio\/agents(?:\/|$)/;
const EDITOR_PAGE = /^\/studio\/(?!agents(?:\/|$))[^/]+(?:\/preview)?\/?$/;

export function isEditorPage(pathname: string): boolean {
  return EDITOR_PAGE.test(pathname);
}

const ICONS: Record<string, LucideIcon> = {
  "/studio": Target,
  "/runs": ListChecks,
  "/agents": Users,
  "/control": ShieldCheck,
  "/evals": ChartNoAxesColumn,
  "/docs": BookOpen,
};

export function primaryLinks(items: readonly NavItem[]): ShellLink[] {
  const main = items.filter((item) => item.href !== "/docs");
  const links: ShellLink[] = [{ href: "/", label: "Home", icon: House, exact: true }];
  if (items.some((item) => item.href === "/studio"))
    links.push({
      href: "/projects",
      label: "Projects",
      icon: LayoutGrid,
      match: (pathname) => pathname === "/projects" || PROJECT_PAGE.test(pathname),
    });
  for (const item of main) {
    const link: ShellLink = {
      href: item.href,
      label: item.label,
      icon: ICONS[item.href] ?? AppWindow,
    };
    if (item.href === "/studio") link.exact = true;
    if (item.href === "/agents")
      link.match = (pathname) =>
        pathname === "/agents" ||
        pathname.startsWith("/agents/") ||
        STUDIO_AGENT_PAGE.test(pathname);
    links.push(link);
    if (item.href === "/agents")
      links.push({ href: "/workflows", label: "Workflows", icon: Workflow });
  }
  return links;
}

export function secondaryLinks(statusPage: boolean): ShellLink[] {
  const links: ShellLink[] = [{ href: "/docs", label: "Docs", icon: BookOpen }];
  if (statusPage) links.push({ href: "/status", label: "Model status", icon: Activity });
  links.push({ href: "/settings", label: "Settings", icon: Settings });
  return links;
}

export function isActive(pathname: string, link: ShellLink): boolean {
  if (link.match !== undefined) return link.match(pathname);
  if (link.exact === true) return pathname === link.href;
  return pathname === link.href || pathname.startsWith(`${link.href}/`);
}
