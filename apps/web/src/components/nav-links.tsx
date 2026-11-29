"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

import { NAV_ITEMS } from "@/lib/site";
import { cn } from "@/lib/utils";

const PLACEMENT = {
  header: "gap-0.5",
  row: "gap-0.5",
} as const;

export function NavLinks({
  className,
  placement = "header",
  items = NAV_ITEMS,
}: {
  className?: string;
  placement?: keyof typeof PLACEMENT;
  items?: readonly { href: string; label: string }[];
}) {
  const pathname = usePathname();
  return (
    <ul className={cn("flex items-center", PLACEMENT[placement], className)}>
      {items.map((item) => {
        const current = pathname === item.href || pathname.startsWith(`${item.href}/`);
        return (
          <li key={item.href} className="shrink-0">
            <Link
              href={item.href}
              aria-current={current ? "page" : undefined}
              className="tab font-normal"
            >
              {item.label}
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
