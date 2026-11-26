import { NAV_ITEMS } from "./site";

export interface NavItem {
  href: string;
  label: string;
}

export interface FeatureNavItem extends NavItem {
  feature: "studio";
  after: string;
}

export const FEATURE_NAV_ITEMS: readonly FeatureNavItem[] = [
  { feature: "studio", href: "/studio", label: "Studio", after: "/runs" },
];

export function navItems(enabled: Readonly<Record<FeatureNavItem["feature"], boolean>>): NavItem[] {
  const items: NavItem[] = NAV_ITEMS.map(({ href, label }) => ({ href, label }));
  for (const { feature, after, href, label } of FEATURE_NAV_ITEMS) {
    if (!enabled[feature]) continue;
    const position = items.findIndex((item) => item.href === after);
    items.splice(position === -1 ? items.length : position + 1, 0, { href, label });
  }
  return items;
}
