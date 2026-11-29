import {
  Activity,
  AppWindow,
  BookOpen,
  ChartNoAxesColumn,
  House,
  ListChecks,
  type LucideIcon,
  Settings,
  ShieldCheck,
  Users,
  Workflow,
} from "lucide-react";

import type { NavItem } from "@/lib/nav";

export interface ShellLink {
  href: string;
  label: string;
  icon: LucideIcon;
  exact?: boolean;
}

const ICONS: Record<string, LucideIcon> = {
  "/studio": AppWindow,
  "/runs": ListChecks,
  "/agents": Users,
  "/control": ShieldCheck,
  "/evals": ChartNoAxesColumn,
  "/docs": BookOpen,
};

export function primaryLinks(items: readonly NavItem[]): ShellLink[] {
  const main = items.filter((item) => item.href !== "/docs");
  const links: ShellLink[] = [{ href: "/", label: "Home", icon: House, exact: true }];
  for (const item of main) {
    links.push({ href: item.href, label: item.label, icon: ICONS[item.href] ?? AppWindow });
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
  if (link.exact === true) return pathname === link.href;
  return pathname === link.href || pathname.startsWith(`${link.href}/`);
}
